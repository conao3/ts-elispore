//! The parts of a package's source that describe it to a reader.
use crate::{
    archive::{self, Package},
    sexp::{self, Sexp},
};
use anyhow::Result;
use regex::{Captures, Regex};
use serde::Serialize;
use std::{collections::BTreeMap, sync::LazyLock};

const EXCERPT_WORDS: usize = 120;

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Details {
    pub version: String,
    /// The first prose paragraphs of the main library's commentary.
    pub commentary: Vec<String>,
    /// The length of the whole commentary.
    pub commentary_words: usize,
    /// Name and first documentation line, in the order of the source.
    pub commands: Vec<(String, String)>,
    pub options: Vec<(String, String)>,
}

pub fn extract(package: &Package, bytes: &[u8]) -> Result<Details> {
    let files = archive::files(package, bytes)?;
    let main = format!("{}.el", files.name);
    let is_main = |path: &str| path.rsplit('/').next() == Some(&main);
    let mut details = Details {
        version: package.version.clone(),
        ..Details::default()
    };
    if let Some((_, text)) = files.libraries.iter().find(|(path, _)| is_main(path)) {
        (details.commentary, details.commentary_words) = commentary(text);
    }
    let (mut commands, mut options) = (Definitions::default(), Definitions::default());
    // The main library comes first, because the page shows the first entries.
    let (first, rest): (Vec<_>, Vec<_>) =
        files.libraries.iter().partition(|(path, _)| is_main(path));
    for (_, text) in first.into_iter().chain(rest) {
        // One unreadable library does not hide the others.
        for form in sexp::parse(text).unwrap_or_default() {
            definitions(&form, &mut commands, &mut options);
        }
    }
    details.commands = commands.0;
    details.options = options.0;
    Ok(details)
}

#[derive(Default)]
struct Definitions(Vec<(String, String)>, BTreeMap<String, usize>);

impl Definitions {
    fn add(&mut self, name: &str, doc: Option<&str>) {
        // Two hyphens mark a name as internal.
        if name.contains("--") {
            return;
        }
        let doc = doc.map(summary).unwrap_or_default();
        if let Some(&at) = self.1.get(name) {
            if self.0[at].1.is_empty() {
                self.0[at].1 = doc;
            }
            return;
        }
        self.1.insert(name.to_owned(), self.0.len());
        self.0.push((name.to_owned(), doc));
    }
}

fn definitions(form: &Sexp, commands: &mut Definitions, options: &mut Definitions) {
    let Some(xs) = form.list() else { return };
    let Some(head) = xs.first().and_then(Sexp::atom) else {
        return;
    };
    if matches!(
        head,
        "progn" | "eval-and-compile" | "when" | "unless" | "if" | "with-eval-after-load"
    ) {
        for x in &xs[1..] {
            definitions(x, commands, options);
        }
        return;
    }
    let Some(name) = xs.get(1).and_then(Sexp::atom) else {
        return;
    };
    let doc = |at: usize| xs.get(at).and_then(Sexp::text);
    match head {
        "defcustom" => options.add(name, doc(3)),
        "defun" | "cl-defun" | "defsubst" | "defmacro" | "cl-defmethod" => {
            let interactive = |x: &Sexp| {
                x.list()
                    .is_some_and(|x| x.first().and_then(Sexp::atom) == Some("interactive"))
            };
            if xs.iter().skip(3).take(4).any(interactive) {
                commands.add(name, doc(3));
            }
        }
        "define-minor-mode" | "define-global-minor-mode" => commands.add(name, doc(2)),
        "define-globalized-minor-mode" | "define-generic-mode" => commands.add(name, None),
        "define-derived-mode" => commands.add(name, doc(4)),
        "transient-define-prefix" => commands.add(name, doc(3)),
        _ => {}
    }
}

/// The value of a string literal.
fn unescape(literal: &str) -> String {
    let mut out = String::new();
    let mut chars = literal.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('\n') | None => {}
            Some('n') => out.push('\n'),
            Some('t') => out.push('\t'),
            Some(c) => out.push(c),
        }
    }
    out
}

static KEY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\\\[([^\]]+)\]|\\[<{][^>}]*[>}]|\\=").unwrap());

/// The first line of a documentation string, which describes the whole symbol.
/// Some authors wrap the first sentence, so join lines until it ends.
fn summary(literal: &str) -> String {
    let doc = unescape(literal);
    let doc = KEY.replace_all(&doc, |c: &Captures| {
        c.get(1)
            .map(|command| format!("M-x {}", command.as_str()))
            .unwrap_or_default()
    });
    let mut out = String::new();
    for line in doc.trim().lines().take(3) {
        let line = line.trim();
        if line.is_empty() {
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(line);
        if line.ends_with(['.', '!', '?', ':', ')']) {
            break;
        }
    }
    out
}

static SECTION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?mi)^;;;+[ \t]*Commentary:?[ \t]*$").unwrap());
static HEADING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^;;;+[ \t]*[A-Z]").unwrap());

fn commentary(text: &str) -> (Vec<String>, usize) {
    let Some(start) = SECTION.find(text) else {
        return (Vec::new(), 0);
    };
    let lines: Vec<&str> = text[start.end()..]
        .lines()
        .skip(1)
        .take_while(|line| {
            (line.starts_with(';') || line.trim().is_empty()) && !HEADING.is_match(line)
        })
        .map(|line| {
            let line = line.trim_start_matches(';');
            line.strip_prefix(' ').unwrap_or(line).trim_end()
        })
        .collect();
    let words = lines.iter().map(|l| l.split_whitespace().count()).sum();
    let mut excerpt: Vec<String> = Vec::new();
    let mut taken = 0;
    for paragraph in lines.split(|line| line.is_empty()) {
        if !is_prose(paragraph) {
            // Prose after a list or an example usually refers to it.
            if excerpt.is_empty() {
                continue;
            }
            break;
        }
        let count: usize = paragraph.iter().map(|l| l.split_whitespace().count()).sum();
        if taken + count > EXCERPT_WORDS && !excerpt.is_empty() {
            break;
        }
        excerpt.push(clip(&paragraph.join(" ")));
        taken += count;
    }
    (excerpt, words)
}

/// Keep whole sentences of a paragraph that is longer than an excerpt.
fn clip(paragraph: &str) -> String {
    let words: Vec<&str> = paragraph.split_whitespace().collect();
    if words.len() <= EXCERPT_WORDS {
        return words.join(" ");
    }
    let end = words[..EXCERPT_WORDS]
        .iter()
        .rposition(|word| word.ends_with('.'))
        .map_or(EXCERPT_WORDS, |at| at + 1);
    words[..end].join(" ")
}

/// Headings, code, tables, lists and license notices do not introduce a package.
fn is_prose(lines: &[&str]) -> bool {
    let text = lines.join(" ");
    let letters = text
        .chars()
        .filter(|c| c.is_alphabetic() || c.is_whitespace());
    text.split_whitespace().count() >= 8
        && letters.count() * 10 >= text.chars().count() * 8
        && lines.iter().all(|line| !line.starts_with([' ', '\t']))
        // A paragraph that ends with a colon introduces an example.
        && text.trim_end().ends_with(['.', '!', '?', ')'])
        && !text.starts_with(['*', '-', '#', '|', '(', '+', '=', '`'])
        && ![
            "free software",
            "warranty",
            "Copyright",
            "http://www.gnu.org/licenses",
        ]
        .iter()
        .any(|s| text.contains(s))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOURCE: &str = r#";;; demo.el --- Demo -*- lexical-binding: t; -*-

;;; Commentary:

;; Demo
;; ====

;; Demo shows how an extraction works for a small package with
;; two lines of prose.
;;
;; To start this demo in a buffer of your choice, evaluate:
;;
;;   (demo-mode 1)
;;
;; This paragraph follows an example and is not part of the excerpt here.

;;; Code:

(defcustom demo-width 3
  "Width of the demo in columns.
More text."
  :type 'integer)
(defcustom demo--secret nil "Internal." :type 'boolean)
(defun demo-helper () "Not a command." 1)
(defun demo-start (n)
  "Start the \"demo\" N times,
or once.  See \\[demo-stop]."
  (declare (indent 1))
  (interactive "p")
  n)
(progn
  ;;;###autoload
  (define-minor-mode demo-mode
    "Toggle Demo mode." :global t))
(define-derived-mode demo-list-mode special-mode "Demo" "List demos.")
(define-globalized-minor-mode demo-global-mode demo-mode demo-on)
(defun demo-key () (interactive) (list ?\" ?\( "text"))
"#;

    fn package(name: &str) -> Package {
        Package {
            key: format!("melpa/{name}"),
            name: name.into(),
            version: "1.0".into(),
            url: String::new(),
            kind: "single".into(),
        }
    }

    #[test]
    fn extracts_public_definitions_and_prose() {
        let details = extract(&package("demo"), SOURCE.as_bytes()).unwrap();
        let pair = |a: &str, b: &str| (a.to_owned(), b.to_owned());
        assert_eq!(details.version, "1.0");
        assert_eq!(
            details.commands,
            [
                pair(
                    "demo-start",
                    "Start the \"demo\" N times, or once.  See M-x demo-stop."
                ),
                pair("demo-mode", "Toggle Demo mode."),
                pair("demo-list-mode", "List demos."),
                pair("demo-global-mode", ""),
                pair("demo-key", ""),
            ]
        );
        assert_eq!(
            details.options,
            [pair("demo-width", "Width of the demo in columns.")]
        );
        assert_eq!(
            details.commentary,
            ["Demo shows how an extraction works for a small package with two lines of prose."]
        );
        assert_eq!(details.commentary_words, 43);
    }

    #[test]
    fn package_without_commentary_is_empty() {
        let details = extract(&package("x"), b"(defvar x 1)\n").unwrap();
        assert_eq!((details.commentary.len(), details.commentary_words), (0, 0));
    }
}
