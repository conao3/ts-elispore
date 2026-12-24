use anyhow::{bail, Context, Result};
use clap::Parser;
use elispore_check::{
    archive::{self, Package, MAX_BYTES},
    details::{self, Details},
    melpazoid, policy, RULE_SET_VERSION,
};
use futures::{stream, StreamExt};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    fs::OpenOptions,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::sync::Semaphore;

const MAX_RETRIES: u32 = 3;
#[cfg(not(test))]
const RETRY_BASE_DELAY: Duration = Duration::from_millis(500);
#[cfg(test)]
const RETRY_BASE_DELAY: Duration = Duration::from_millis(10);

/// Requests in flight to one host, whatever `--jobs` is.
const MAX_REQUESTS_PER_HOST: usize = 8;
/// A server that asks for a longer pause ends the request instead.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(120);

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Parser)]
#[command(
    version,
    about = "Check Emacs Lisp packages against MELPA's CONTRIBUTING.org and melpazoid"
)]
struct Args {
    #[arg(
        long,
        value_delimiter = ',',
        default_value = "melpa,gnu-elpa,nongnu-elpa"
    )]
    source: Vec<String>,
    #[arg(long)]
    github_list: Option<PathBuf>,
    #[arg(long, num_args = 1..)]
    only: Vec<String>,
    #[arg(long, default_value_t = 32, value_parser = clap::value_parser!(u16).range(1..=1024))]
    jobs: u16,
    #[arg(long)]
    cache: Option<PathBuf>,
    #[arg(long, default_value = "public/checks.json")]
    output: PathBuf,
    /// Write the commands, user options and commentary of the packages to this
    /// file instead of checking them.
    #[arg(long)]
    details: Option<PathBuf>,
    #[arg(long)]
    force: bool,
    #[arg(long, default_value_t = 0.05)]
    max_error_rate: f64,
    #[arg(long)]
    max_source_error_rate: Option<f64>,
}

#[derive(Serialize, Deserialize)]
struct Source {
    label: String,
    url: String,
    quote: String,
}

#[derive(Serialize, Deserialize)]
struct Rule {
    id: String,
    title: String,
    description: String,
    level: String,
    sources: Vec<Source>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Check {
    version: String,
    failed: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    skipped: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    error: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    version: u32,
    generated_at: String,
    rules: Vec<Rule>,
    results: BTreeMap<String, Check>,
}

struct BatchOptions {
    only_filtered: bool,
    force: bool,
    jobs: u16,
    max_error_rate: f64,
    max_source_error_rate: f64,
}

struct BatchSummary {
    results: BTreeMap<String, Check>,
    reused: usize,
    preserved: usize,
    checked: usize,
}

fn is_retryable_status(status: reqwest::StatusCode) -> bool {
    status.as_u16() == 408 || status.as_u16() == 429 || status.is_server_error()
}

/// An HTTP client that shares the per-host request limit between its callers.
struct Fetcher {
    client: reqwest::Client,
    hosts: Mutex<HashMap<String, Arc<Semaphore>>>,
}

impl Fetcher {
    fn new(client: reqwest::Client) -> Self {
        Self {
            client,
            hosts: Mutex::default(),
        }
    }

    fn host(&self, url: &reqwest::Url) -> Arc<Semaphore> {
        let host = url.host_str().unwrap_or_default().to_owned();
        self.hosts
            .lock()
            .unwrap()
            .entry(host)
            .or_insert_with(|| Arc::new(Semaphore::new(MAX_REQUESTS_PER_HOST)))
            .clone()
    }

    async fn head(&self, url: &str) -> Result<reqwest::header::HeaderMap> {
        let (headers, _) = self.request(reqwest::Method::HEAD, url, false).await?;
        Ok(headers)
    }

    async fn get(&self, url: &str) -> Result<(reqwest::header::HeaderMap, Vec<u8>)> {
        self.request(reqwest::Method::GET, url, true).await
    }

    /// Holds the host's slot during retries, so a busy server gets fewer requests.
    async fn request(
        &self,
        method: reqwest::Method,
        url: &str,
        need_body: bool,
    ) -> Result<(reqwest::header::HeaderMap, Vec<u8>)> {
        let url = reqwest::Url::parse(url)?;
        let _slot = self.host(&url).acquire_owned().await?;
        request_with_retry(
            || self.client.request(method.clone(), url.clone()),
            need_body,
        )
        .await
    }
}

/// The pause a 429 or 503 response asks for, in seconds or as an HTTP date.
fn retry_after(
    status: reqwest::StatusCode,
    headers: &reqwest::header::HeaderMap,
    now: chrono::DateTime<chrono::Utc>,
) -> Option<Duration> {
    if ![429, 503].contains(&status.as_u16()) {
        return None;
    }
    let value = headers
        .get(reqwest::header::RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim();
    if let Ok(seconds) = value.parse() {
        return Some(Duration::from_secs(seconds));
    }
    let at = chrono::DateTime::parse_from_rfc2822(value).ok()?;
    Some((at.to_utc() - now).to_std().unwrap_or_default())
}

async fn request_with_retry<F>(
    mut build: F,
    need_body: bool,
) -> Result<(reqwest::header::HeaderMap, Vec<u8>)>
where
    F: FnMut() -> reqwest::RequestBuilder,
{
    for attempt in 0..=MAX_RETRIES {
        let sent = build().send().await;
        let response = match sent {
            Ok(response) => response,
            Err(error) => {
                if attempt < MAX_RETRIES {
                    tokio::time::sleep(RETRY_BASE_DELAY * (1 << attempt)).await;
                    continue;
                }
                return Err(error.into());
            }
        };
        if is_retryable_status(response.status()) {
            let backoff = RETRY_BASE_DELAY * (1 << attempt);
            let pause = retry_after(response.status(), response.headers(), chrono::Utc::now())
                .map_or(backoff, |asked| asked.max(backoff));
            if attempt < MAX_RETRIES && pause <= MAX_RETRY_AFTER {
                tokio::time::sleep(pause).await;
                continue;
            }
            return Err(response.error_for_status().unwrap_err().into());
        }
        let mut response = response.error_for_status()?;
        let headers = response.headers().clone();
        if !need_body {
            return Ok((headers, Vec::new()));
        }
        if response
            .content_length()
            .is_some_and(|n| n > MAX_BYTES as u64)
        {
            bail!("response exceeds size limit");
        }
        let mut bytes = Vec::new();
        let mut stream_err = None;
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) => {
                    if bytes.len() + chunk.len() > MAX_BYTES {
                        bail!("response exceeds size limit");
                    }
                    bytes.extend_from_slice(&chunk);
                }
                Ok(None) => break,
                Err(error) => {
                    stream_err = Some(error);
                    break;
                }
            }
        }
        if let Some(error) = stream_err {
            if attempt < MAX_RETRIES {
                tokio::time::sleep(RETRY_BASE_DELAY * (1 << attempt)).await;
                continue;
            }
            return Err(error.into());
        }
        return Ok((headers, bytes));
    }
    unreachable!()
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)?;
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("checks.json");
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(".{name}.tmp.{}.{seq}", std::process::id()));
    let write_result: Result<()> = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();
    if let Err(error) = write_result {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(error);
    }
    if let Err(error) = std::fs::rename(&tmp_path, path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(error.into());
    }
    Ok(())
}

async fn check(
    client: &Fetcher,
    package: &Package,
    cached: Option<&Check>,
    force: bool,
) -> Result<(Check, bool)> {
    let mut version = package.version.clone();
    if package.kind == "github" {
        let headers = client.head(&package.url).await?;
        version = headers
            .get(reqwest::header::ETAG)
            .context("GitHub response has no ETag")?
            .to_str()?
            .to_owned();
    }
    if let Some(cached) = cached.filter(|c| !force && c.error.is_none() && c.version == version) {
        return Ok((cached.clone(), true));
    }
    let (headers, bytes) = client.get(&package.url).await?;
    if package.kind == "github" {
        version = headers
            .get(reqwest::header::ETAG)
            .context("GitHub response has no ETag")?
            .to_str()?
            .to_owned();
    }
    let facts = archive::unpack(package, &bytes)?;
    let advice = policy::advice(facts.clone());
    let results = policy::evaluate(facts);
    let mut failed: Vec<String> = results
        .iter()
        .filter(|(_, (applies, pass))| *applies && !pass)
        .map(|(id, _)| id.clone())
        .collect();
    failed.extend(advice);
    let skipped = results
        .into_iter()
        .filter(|(_, (applies, _))| !applies)
        .map(|(id, _)| id)
        .collect();
    Ok((
        Check {
            version,
            failed,
            skipped,
            error: None,
        },
        false,
    ))
}

async fn write_details(
    client: &Fetcher,
    packages: &[Package],
    jobs: u16,
    max_error_rate: f64,
    output: &Path,
) -> Result<()> {
    let mut pending = stream::iter(packages.iter().map(|package| async move {
        let result = async {
            let (_, bytes) = client.get(&package.url).await?;
            details::extract(package, &bytes)
        };
        (package, result.await)
    }))
    .buffer_unordered(usize::from(jobs));
    let mut results: BTreeMap<&str, Details> = BTreeMap::new();
    while let Some((package, result)) = pending.next().await {
        match result {
            Ok(value) => {
                results.insert(&package.key, value);
            }
            Err(error) => eprintln!("warning: {}: {error:#}", package.key),
        }
    }
    let errors = packages.len() - results.len();
    if errors as f64 > max_error_rate * packages.len() as f64 {
        bail!("could not read {errors} of {} packages", packages.len());
    }
    write_atomic(output, &serde_json::to_vec(&results)?)?;
    println!("Details: {}; errors: {errors}", results.len());
    Ok(())
}

async fn evaluate_batch(
    client: &Fetcher,
    packages: &[Package],
    cached: Option<&Report>,
    options: &BatchOptions,
) -> Result<BatchSummary> {
    if !(0.0..=1.0).contains(&options.max_error_rate) || options.max_error_rate.is_nan() {
        bail!("--max-error-rate must be between 0.0 and 1.0");
    }
    if !(0.0..=1.0).contains(&options.max_source_error_rate)
        || options.max_source_error_rate.is_nan()
    {
        bail!("--max-source-error-rate must be between 0.0 and 1.0");
    }
    let mut pending = stream::iter(packages.iter().map(|p| {
        let old = cached.and_then(|c| c.results.get(&p.key));
        async move {
            let result = check(client, p, old, options.force).await;
            (p, old, result)
        }
    }))
    .buffer_unordered(usize::from(options.jobs));
    let mut results = if options.only_filtered {
        cached.map(|c| c.results.clone()).unwrap_or_default()
    } else {
        BTreeMap::new()
    };
    let mut reused = 0usize;
    let mut preserved = 0usize;
    let mut failed_attempts = 0usize;
    let mut source_counts: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    while let Some((package, old, result)) = pending.next().await {
        let source_name = package.key.split('/').next().unwrap_or_default().to_owned();
        let counts = source_counts.entry(source_name).or_insert((0, 0));
        counts.0 += 1;
        let value = match result {
            Ok((value, hit)) => {
                reused += usize::from(hit);
                value
            }
            Err(error) => {
                failed_attempts += 1;
                counts.1 += 1;
                if let Some(previous) = old.filter(|c| c.error.is_none()) {
                    eprintln!(
                        "warning: {}: check failed ({error:#}); keeping cached result",
                        package.key
                    );
                    reused += 1;
                    preserved += 1;
                    previous.clone()
                } else {
                    Check {
                        version: package.version.clone(),
                        failed: Vec::new(),
                        skipped: Vec::new(),
                        error: Some(format!("{error:#}")),
                    }
                }
            }
        };
        results.insert(package.key.clone(), value);
    }
    if !packages.is_empty() {
        let overall_rate = failed_attempts as f64 / packages.len() as f64;
        if overall_rate > options.max_error_rate {
            bail!(
                "check error rate {:.2}% ({failed_attempts}/{}) exceeds --max-error-rate {:.2}%",
                overall_rate * 100.0,
                packages.len(),
                options.max_error_rate * 100.0
            );
        }
        for (source, (total, failed)) in &source_counts {
            let rate = *failed as f64 / *total as f64;
            if rate > options.max_source_error_rate {
                bail!(
                    "check error rate for {source} {:.2}% ({failed}/{total}) exceeds source limit {:.2}%",
                    rate * 100.0,
                    options.max_source_error_rate * 100.0
                );
            }
        }
    }
    Ok(BatchSummary {
        results,
        reused,
        preserved,
        checked: packages.len(),
    })
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = Args::parse();
    let max_source_error_rate = args
        .max_source_error_rate
        .unwrap_or_else(|| (args.max_error_rate * 4.0).min(1.0));
    let client = Fetcher::new(
        reqwest::Client::builder()
            .timeout(Duration::from_secs(90))
            .connect_timeout(Duration::from_secs(20))
            .user_agent("elispore-check/0.1")
            .build()?,
    );
    let cache_path = args.cache.as_ref().unwrap_or(&args.output);
    let cache: Option<Report> = if cache_path.exists() {
        Some(serde_json::from_slice(&std::fs::read(cache_path)?).context("invalid cache JSON")?)
    } else {
        None
    };
    let cached = cache.as_ref().filter(|c| c.version == RULE_SET_VERSION);
    let mut packages = Vec::new();
    for source in &args.source {
        let base = match source.as_str() {
            "melpa" => "https://melpa.org/packages",
            "gnu-elpa" => "https://elpa.gnu.org/packages",
            "nongnu-elpa" => "https://elpa.nongnu.org/nongnu",
            "github" => {
                let path = args
                    .github_list
                    .as_ref()
                    .context("--source github requires --github-list")?;
                for line in std::fs::read_to_string(path)?
                    .lines()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && !s.starts_with('#'))
                {
                    packages.push(archive::github(line)?);
                }
                continue;
            }
            _ => bail!("unknown source: {source}"),
        };
        let url = format!("{base}/archive-contents");
        let (_, bytes) = client
            .get(&url)
            .await
            .with_context(|| format!("fetch {source} index"))?;
        packages.extend(archive::index(source, base, std::str::from_utf8(&bytes)?)?);
    }
    let only_filtered = !args.only.is_empty();
    packages
        .retain(|p| !only_filtered || args.only.contains(&p.name) || args.only.contains(&p.key));
    packages.sort_by(|a, b| a.key.cmp(&b.key));
    packages.dedup_by(|a, b| a.key == b.key);
    if let Some(output) = &args.details {
        return write_details(&client, &packages, args.jobs, args.max_error_rate, output).await;
    }
    let summary = evaluate_batch(
        &client,
        &packages,
        cached,
        &BatchOptions {
            only_filtered,
            force: args.force,
            jobs: args.jobs,
            max_error_rate: args.max_error_rate,
            max_source_error_rate,
        },
    )
    .await?;
    let results = summary.results;
    let mut rules: Vec<_> = policy::rules()
        .into_iter()
        .map(|r| Rule {
            id: r.id,
            title: r.title,
            description: r.description,
            level: "required".into(),
            sources: r
                .sources
                .into_iter()
                .map(|s| Source {
                    label: s.label,
                    url: s.url,
                    quote: s.quote,
                })
                .collect(),
        })
        .collect();
    rules.extend(melpazoid::advice().into_iter().map(|a| {
        Rule {
            id: a.id,
            title: a.message,
            description: String::new(),
            level: "advice".into(),
            sources: a
                .sources
                .into_iter()
                .map(|(line, quote)| Source {
                    label: "melpazoid.el".into(),
                    url: format!(
                        "https://github.com/riscy/melpazoid/blob/{}/melpazoid/melpazoid.el#L{line}",
                        melpazoid::COMMIT
                    ),
                    quote,
                })
                .collect(),
        }
    }));
    let errors = results.values().filter(|r| r.error.is_some()).count();
    let downloaded = summary.checked.saturating_sub(summary.reused);
    println!(
        "Packages: {}; checked: {}; errors: {errors}; cached: {}; preserved: {}; downloaded: {downloaded}",
        results.len(),
        summary.checked,
        summary.reused,
        summary.preserved,
    );
    for rule in &rules {
        let checked = results
            .values()
            .filter(|r| r.error.is_none() && !r.skipped.contains(&rule.id))
            .count();
        let passed = results
            .values()
            .filter(|r| {
                r.error.is_none() && !r.skipped.contains(&rule.id) && !r.failed.contains(&rule.id)
            })
            .count();
        println!(
            "{}: {passed}/{checked} ({:.2}%)",
            rule.id,
            if checked == 0 {
                0.0
            } else {
                passed as f64 / checked as f64 * 100.0
            }
        );
    }
    let report = Report {
        version: RULE_SET_VERSION,
        generated_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        rules,
        results,
    };
    write_atomic(&args.output, &serde_json::to_vec(&report)?)?;
    println!(
        "Output: {} ({} bytes)",
        args.output.display(),
        std::fs::metadata(&args.output)?.len()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn fetcher() -> Fetcher {
        Fetcher::new(reqwest::Client::new())
    }

    fn package() -> Package {
        Package {
            key: "melpa/sample".into(),
            name: "sample".into(),
            version: "1.0".into(),
            url: "http://127.0.0.1:1/unreachable".into(),
            kind: "single".into(),
        }
    }

    fn server(status: &str, text: &str) -> (String, std::thread::JoinHandle<()>) {
        sequence_server(vec![(status.to_owned(), text.to_owned())])
    }

    fn sequence_server(responses: Vec<(String, String)>) -> (String, std::thread::JoinHandle<()>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            for (status, text) in responses {
                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nETag: sample-head\r\nConnection: close\r\n\r\n{text}",
                    text.len()
                );
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = [0u8; 4096];
                let _ = stream.read(&mut request);
                stream.write_all(response.as_bytes()).unwrap();
            }
        });
        (url, handle)
    }

    #[test]
    fn retry_after_reads_seconds_and_dates_on_throttling_responses() {
        let now = "2026-01-01T00:00:00Z".parse().unwrap();
        let pause = |status: u16, value: &str| {
            let mut headers = reqwest::header::HeaderMap::new();
            headers.insert(reqwest::header::RETRY_AFTER, value.parse().unwrap());
            retry_after(status.try_into().unwrap(), &headers, now).map(|d| d.as_secs())
        };
        assert_eq!(pause(429, "7"), Some(7));
        assert_eq!(pause(503, "Thu, 01 Jan 2026 00:00:30 GMT"), Some(30));
        assert_eq!(pause(503, "Wed, 31 Dec 2025 00:00:00 GMT"), Some(0));
        assert_eq!(pause(500, "7"), None);
        assert_eq!(pause(429, "soon"), None);
    }

    #[tokio::test]
    async fn waits_as_long_as_the_server_asks() {
        let (url, handle) = sequence_server(vec![
            (
                "429 Too Many Requests\r\nRetry-After: 1".into(),
                String::new(),
            ),
            ("200 OK".into(), "ready".into()),
        ]);
        let start = std::time::Instant::now();
        let (_, body) = fetcher().get(&url).await.unwrap();
        handle.join().unwrap();
        assert_eq!(body, b"ready");
        assert!(start.elapsed() >= Duration::from_secs(1));

        let (url, handle) = server("503 Service Unavailable\r\nRetry-After: 3600", "");
        assert!(fetcher().get(&url).await.is_err());
        handle.join().unwrap();
    }

    #[tokio::test]
    async fn limits_requests_in_flight_per_host() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let active = Arc::new(AtomicU64::new(0));
        let peak = Arc::new(AtomicU64::new(0));
        let total = MAX_REQUESTS_PER_HOST * 3;
        let handle = std::thread::spawn({
            let peak = peak.clone();
            move || {
                let workers: Vec<_> = (0..total)
                    .map(|_| {
                        let (mut stream, _) = listener.accept().unwrap();
                        let (active, peak) = (active.clone(), peak.clone());
                        std::thread::spawn(move || {
                            peak.fetch_max(
                                active.fetch_add(1, Ordering::SeqCst) + 1,
                                Ordering::SeqCst,
                            );
                            let _ = stream.read(&mut [0u8; 4096]);
                            std::thread::sleep(Duration::from_millis(50));
                            active.fetch_sub(1, Ordering::SeqCst);
                            stream
                                .write_all(
                                    b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                                )
                                .unwrap();
                        })
                    })
                    .collect();
                for worker in workers {
                    worker.join().unwrap();
                }
            }
        });
        let client = fetcher();
        futures::future::join_all((0..total).map(|_| client.get(&url)))
            .await
            .into_iter()
            .for_each(|result| assert!(result.is_ok()));
        handle.join().unwrap();
        assert_eq!(peak.load(Ordering::SeqCst), MAX_REQUESTS_PER_HOST as u64);
    }

    #[tokio::test]
    async fn cache_hit_needs_no_package_request() {
        let client = fetcher();
        let old = Check {
            version: "1.0".into(),
            failed: vec![],
            skipped: vec![],
            error: None,
        };
        let (_, hit) = check(&client, &package(), Some(&old), false).await.unwrap();
        assert!(hit);
        assert!(check(&client, &package(), Some(&old), true).await.is_err());
        let stale = Check {
            version: "0.9".into(),
            ..old.clone()
        };
        assert!(check(&client, &package(), Some(&stale), false)
            .await
            .is_err());
        let error = Check {
            error: Some("network".into()),
            ..old
        };
        assert!(check(&client, &package(), Some(&error), false)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn download_evaluates_fixture_and_errors_propagate() {
        let client = fetcher();
        for (status, text, success) in [
            ("200 OK", include_str!("../tests/fixtures/sample.el"), true),
            ("200 OK", "(", false),
            ("404 Not Found", "missing", false),
        ] {
            let (url, handle) = server(status, text);
            let result = check(&client, &Package { url, ..package() }, None, false).await;
            handle.join().unwrap();
            assert_eq!(result.is_ok(), success);
            if let Ok((result, hit)) = result {
                assert!(!hit);
                assert!(result.failed.is_empty());
            }
        }
    }

    #[tokio::test]
    async fn retries_transient_503_and_succeeds() {
        let sample = include_str!("../tests/fixtures/sample.el").to_owned();
        let (url, handle) = sequence_server(vec![
            ("503 Service Unavailable".into(), "busy".into()),
            ("503 Service Unavailable".into(), "busy".into()),
            ("200 OK".into(), sample),
        ]);
        let (result, hit) = check(&fetcher(), &Package { url, ..package() }, None, false)
            .await
            .unwrap();
        handle.join().unwrap();
        assert!(!hit);
        assert!(result.error.is_none());
        assert!(result.failed.is_empty());
    }

    #[tokio::test]
    async fn preserves_healthy_cache_on_500_and_enforces_error_rate_guard() {
        let (url_fail, handle_fail) = sequence_server(vec![
            ("500 Internal Server Error".into(), "err".into()),
            ("500 Internal Server Error".into(), "err".into()),
            ("500 Internal Server Error".into(), "err".into()),
            ("500 Internal Server Error".into(), "err".into()),
        ]);
        let healthy = Check {
            version: "1.0".into(),
            failed: vec!["author".into()],
            skipped: vec![],
            error: None,
        };
        let mut cached_results = BTreeMap::new();
        let mut packages = Vec::new();
        // 24 cache-hitting healthy packages + 1 updated package that hits HTTP 500 (1/25 = 4% <= 5%)
        for i in 0..24 {
            let key = format!("melpa/pkg-{i:02}");
            cached_results.insert(key.clone(), healthy.clone());
            packages.push(Package {
                key,
                name: format!("pkg-{i:02}"),
                version: "1.0".into(),
                url: "http://127.0.0.1:1/unused".into(),
                kind: "single".into(),
            });
        }
        cached_results.insert("melpa/failing".into(), healthy.clone());
        packages.push(Package {
            key: "melpa/failing".into(),
            name: "failing".into(),
            version: "2.0".into(),
            url: url_fail,
            kind: "single".into(),
        });
        let cached_report = Report {
            version: RULE_SET_VERSION,
            generated_at: "earlier".into(),
            rules: vec![],
            results: cached_results,
        };
        let summary = evaluate_batch(
            &fetcher(),
            &packages,
            Some(&cached_report),
            &BatchOptions {
                only_filtered: false,
                force: false,
                jobs: 4,
                max_error_rate: 0.05,
                max_source_error_rate: 0.20,
            },
        )
        .await
        .unwrap();
        handle_fail.join().unwrap();
        assert_eq!(summary.preserved, 1);
        assert_eq!(summary.results.get("melpa/failing"), Some(&healthy));

        // Exceeding --max-error-rate (e.g. 2/5 = 40% 404 errors > 5%) fails with non-zero error
        let (u1, h1) = server("404 Not Found", "gone");
        let (u2, h2) = server("404 Not Found", "gone");
        let mut small_batch = packages[..3].to_vec();
        small_batch.push(Package {
            key: "melpa/missing-1".into(),
            name: "missing-1".into(),
            version: "1.0".into(),
            url: u1,
            kind: "single".into(),
        });
        small_batch.push(Package {
            key: "melpa/missing-2".into(),
            name: "missing-2".into(),
            version: "1.0".into(),
            url: u2,
            kind: "single".into(),
        });
        let Err(err) = evaluate_batch(
            &fetcher(),
            &small_batch,
            Some(&cached_report),
            &BatchOptions {
                only_filtered: false,
                force: false,
                jobs: 4,
                max_error_rate: 0.05,
                max_source_error_rate: 0.20,
            },
        )
        .await
        else {
            panic!("must fail when error rate exceeds threshold");
        };
        h1.join().unwrap();
        h2.join().unwrap();
        assert!(
            err.to_string().contains("exceeds --max-error-rate"),
            "unexpected error: {err}"
        );
    }

    #[tokio::test]
    async fn only_filter_merges_into_existing_cache() {
        let sample = include_str!("../tests/fixtures/sample.el");
        let (url, handle) = server("200 OK", sample);
        let alpha_cached = Check {
            version: "1.0".into(),
            failed: vec!["footer".into()],
            skipped: vec![],
            error: None,
        };
        let beta_cached = Check {
            version: "1.0".into(),
            failed: vec!["no-cl".into()],
            skipped: vec![],
            error: None,
        };
        let cached_report = Report {
            version: RULE_SET_VERSION,
            generated_at: "earlier".into(),
            rules: vec![],
            results: BTreeMap::from([
                ("melpa/alpha".into(), alpha_cached.clone()),
                ("melpa/beta".into(), beta_cached),
            ]),
        };
        let only_packages = vec![Package {
            key: "melpa/sample".into(),
            name: "sample".into(),
            version: "2.0".into(),
            url: url.clone(),
            kind: "single".into(),
        }];
        let mut report_with_sample = cached_report;
        report_with_sample.results.insert(
            "melpa/sample".into(),
            Check {
                version: "1.0".into(),
                failed: vec!["no-cl".into()],
                skipped: vec![],
                error: None,
            },
        );
        report_with_sample.results.remove("melpa/beta");

        let summary = evaluate_batch(
            &fetcher(),
            &only_packages,
            Some(&report_with_sample),
            &BatchOptions {
                only_filtered: true,
                force: false,
                jobs: 1,
                max_error_rate: 0.05,
                max_source_error_rate: 0.20,
            },
        )
        .await
        .unwrap();
        handle.join().unwrap();
        assert_eq!(summary.results.len(), 2);
        assert_eq!(summary.results.get("melpa/alpha"), Some(&alpha_cached));
        let updated = summary.results.get("melpa/sample").unwrap();
        assert_eq!(updated.version, "2.0");
        assert!(updated.failed.is_empty());
    }

    #[test]
    fn write_atomic_replaces_output_without_leaving_temp_files() {
        let dir = std::env::temp_dir().join(format!("elispore-atomic-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("checks.json");
        std::fs::write(&target, b"{\"old\":true}").unwrap();
        write_atomic(&target, b"{\"new\":true}").unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "{\"new\":true}");
        let entries: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["checks.json"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn github_etag_validates_cache_without_get() {
        let (url, handle) = server("200 OK", "");
        let old = Check {
            version: "sample-head".into(),
            failed: vec![],
            skipped: vec![],
            error: None,
        };
        let (_, hit) = check(
            &fetcher(),
            &Package {
                url,
                kind: "github".into(),
                ..package()
            },
            Some(&old),
            false,
        )
        .await
        .unwrap();
        handle.join().unwrap();
        assert!(hit);
    }

    #[test]
    fn compact_sorted_json_and_optional_error() {
        let report = Report {
            version: RULE_SET_VERSION,
            generated_at: "now".into(),
            rules: vec![],
            results: BTreeMap::from([
                (
                    "z".into(),
                    Check {
                        version: "1".into(),
                        failed: vec![],
                        skipped: vec![],
                        error: Some("failed".into()),
                    },
                ),
                (
                    "a".into(),
                    Check {
                        version: "1".into(),
                        failed: vec!["lexical-binding".into()],
                        skipped: vec![],
                        error: None,
                    },
                ),
            ]),
        };
        let json = serde_json::to_string(&report).unwrap();
        assert!(json.find("\"a\"").unwrap() < json.find("\"z\"").unwrap());
        assert_eq!(json.matches("\"error\"").count(), 1);
        assert!(!json.contains('\n'));
        let decoded: Report = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded.results.len(), 2);
    }
}
