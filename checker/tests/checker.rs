use elispore_check::{archive, melpazoid, policy, scanner, sexp};

const GOOD: &str = include_str!("fixtures/sample.el");
const BAD: &str = include_str!("fixtures/broken.el");

fn package(files: Vec<policy::FileFacts>, main_requires: Vec<String>) -> policy::PackageFacts {
    policy::PackageFacts {
        name: "sample".into(),
        source: "melpa".into(),
        files,
        main_requires,
        has_license_file: false,
        repo_clean: true,
        packaged_docs: false,
    }
}

fn failed(facts: policy::PackageFacts) -> Vec<String> {
    policy::evaluate(facts)
        .into_iter()
        .filter_map(|(id, (applies, pass))| (applies && !pass).then_some(id))
        .collect()
}

fn single(name: &str, text: &str) -> Vec<String> {
    failed(package(
        vec![scanner::scan(name, text, "sample").unwrap()],
        scanner::requirements(text),
    ))
}

#[test]
fn lean_policy_module_imports_the_generated_policy() {
    let lean = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("lean");
    let generated: Vec<_> = std::fs::read_dir(lean.join("LeanRustGen/Embed/elispore_check"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    let [hash] = generated.as_slice() else {
        panic!("expected one generated policy, got {generated:?}");
    };
    assert_eq!(
        std::fs::read_to_string(lean.join("ElisporePolicy.lean")).unwrap(),
        format!("import LeanRustGen.Embed.elispore_check.{hash}.policy\n")
    );
}

#[test]
fn passing_fixture() {
    let results = policy::evaluate(package(
        vec![scanner::scan("sample.el", GOOD, "sample").unwrap()],
        vec![],
    ));
    assert_eq!(
        results.iter().map(|(id, _)| id).collect::<Vec<_>>(),
        policy::rules().iter().map(|r| &r.id).collect::<Vec<_>>()
    );
    assert!(single("sample.el", GOOD).is_empty());
    let advice = scanner::scan("sample.el", GOOD, "sample").unwrap().advice;
    assert!(advice.is_empty(), "{advice:?}");
}

#[test]
fn failing_fixture() {
    assert_eq!(
        single("broken.el", BAD),
        [
            "main-file",
            "packaging-header",
            "file-prefix",
            "lexical-binding",
            "license-notice",
            "requires-main",
            "author",
            "code-section",
            "provide",
            "footer",
            "symbol-prefix",
            "no-cl"
        ]
    );
}

#[test]
fn each_rule_fails_independently() {
    for (id, from, to) in [
        (
            "packaging-header",
            ";;; sample.el --- A sample package",
            ";;; sample.el - A sample package",
        ),
        (
            "lexical-binding",
            "lexical-binding: t",
            "lexical-binding: nil",
        ),
        ("license-notice", "SPDX-License-Identifier:", "License:"),
        ("author", ";; Author:", ";; Writer:"),
        ("code-section", ";;; Code:", ";;; Program:"),
        ("provide", "(provide 'sample)", "(ignore 'sample)"),
        (
            "footer",
            ";;; sample.el ends here",
            ";;; other.el ends here",
        ),
        ("symbol-prefix", "(defvar sample-value", "(defvar unrelated"),
        ("no-cl", "(require 'cl-lib)", "(require 'cl)"),
        ("license-spdx", "GPL-3.0-or-later", "GPL-2.0-only"),
        (
            "license-position",
            ";; SPDX-License-Identifier: GPL-3.0-or-later\n;;; Commentary:\n",
            ";;; Commentary:\n;; SPDX-License-Identifier: GPL-3.0-or-later\n",
        ),
        (
            "requires-unquoted",
            ";; Package-Requires: ()",
            ";; Package-Requires: ((\"emacs\" \"26.1\"))",
        ),
        (
            "url-unquoted",
            ";; Homepage: https://example.org/sample",
            ";; Homepage: \"https://example.org/sample\"",
        ),
        (
            "sharp-quote",
            "(provide 'sample)",
            "(mapcar 'car nil)\n(provide 'sample)",
        ),
        (
            "face-inherit",
            "(provide 'sample)",
            "(defface sample-face '((t :inherit bold :underline t)) \"Face.\")\n(provide 'sample)",
        ),
    ] {
        let text = GOOD.replace(from, to);
        assert_ne!(text, GOOD, "{id}");
        assert_eq!(single("sample.el", &text), [id], "{id}");
    }
}

#[test]
fn package_level_rules() {
    let main = scanner::scan("sample.el", GOOD, "sample").unwrap();
    let extra_text = GOOD.replace("sample.el", "sample-extra.el").replace(
        ";; Package-Requires: ()",
        ";; Package-Requires: ((dash \"2.19\"))",
    );
    let extra = scanner::scan("sample-extra.el", &extra_text, "sample").unwrap();
    assert_eq!(
        failed(package(vec![main.clone(), extra.clone()], vec![])),
        ["requires-main"]
    );
    assert!(failed(package(
        vec![main.clone(), extra.clone()],
        vec!["dash \"2.19\"".into()]
    ))
    .is_empty());
    let other =
        scanner::scan("other.el", &GOOD.replace("sample.el", "other.el"), "sample").unwrap();
    assert_eq!(
        failed(package(vec![main.clone(), other.clone()], vec![])),
        ["file-prefix"]
    );
    assert_eq!(
        failed(package(vec![other], vec![])),
        ["main-file", "file-prefix", "requires-main", "author"]
    );
    for (source, docs, license, clean, expected) in [
        ("melpa", true, true, true, vec!["packaged-docs"]),
        (
            "github",
            true,
            false,
            false,
            vec!["license-file", "repo-clean"],
        ),
        ("gnu-elpa", true, false, false, vec![]),
    ] {
        let facts = policy::PackageFacts {
            source: source.into(),
            packaged_docs: docs,
            has_license_file: license,
            repo_clean: clean,
            ..package(vec![main.clone()], vec![])
        };
        assert_eq!(failed(facts), expected, "{source}");
    }
    let unversioned = scanner::scan(
        "sample.el",
        &GOOD.replace(";; Package-Version: 1.0\n", ""),
        "sample",
    )
    .unwrap();
    for (source, expected) in [("github", vec!["version"]), ("melpa", vec![])] {
        let facts = policy::PackageFacts {
            source: source.into(),
            has_license_file: true,
            ..package(vec![unversioned.clone()], vec![])
        };
        assert_eq!(failed(facts), expected, "{source}");
    }
    let theme = |provide: &str| {
        let text = GOOD
            .replace("sample.el", "sample-theme.el")
            .replace("(provide 'sample)", provide);
        scanner::scan("sample-theme.el", &text, "sample").unwrap()
    };
    for (provide, expected) in [
        ("(provide-theme 'sample)", vec![]),
        ("(ignore 'sample)", vec!["provide"]),
    ] {
        assert_eq!(
            failed(package(vec![main.clone(), theme(provide)], vec![])),
            expected,
            "{provide}"
        );
    }
    let defines = |name: &str, definition: &str, requires: Vec<String>| {
        let text = format!("(defvar {definition} nil)\n");
        let facts = policy::PackageFacts {
            name: name.into(),
            files: vec![scanner::scan(&format!("{name}.el"), &text, name).unwrap()],
            ..package(vec![], requires)
        };
        policy::symbol_prefix(facts)
    };
    assert!(defines("seml-mode", "seml-value", vec![]));
    assert!(defines("ox-zenn", "org-zenn-value", vec![]));
    assert!(defines(
        "leaf-keywords",
        "leaf-value",
        vec!["leaf \"3.0\"".into()]
    ));
    assert!(!defines("leaf-keywords", "leaf-value", vec![]));
    assert!(!defines("dired-git", "dired-value", vec![]));
    assert!(defines("ppp", "with-ppp--buffer", vec![]));
    assert!(defines("sample", "define-sample-thing", vec![]));
    assert!(!defines("sample", "other-value", vec![]));
    assert!(policy::prefixed("sample", "sample-x"));
    assert!(!policy::prefixed("sample", "sample/x"));
    assert!(!policy::prefixed("sample", "samples"));
    assert!(policy::prefixed_file("foo-mode", "foo-bar.el"));
    assert!(policy::prefixed_file("foo-themes", "foo.el"));
    assert!(!policy::prefixed_file("foo", "foobar.el"));
}

#[test]
fn license_position_uses_the_earliest_notice() {
    let text = GOOD.replace(
        ";; SPDX-License-Identifier: GPL-3.0-or-later\n;;; Commentary:\n",
        ";; This program is free software: you can redistribute it\n;;; Commentary:\n;; SPDX-License-Identifier: GPL-3.0-or-later\n",
    );
    assert_ne!(text, GOOD);
    assert!(single("sample.el", &text).is_empty());
}

#[test]
fn requirements_follow_melpazoid() {
    assert_eq!(
        scanner::requirements(";; package-requires: ((emacs \"24.4\"))"),
        ["emacs \"24.4\""]
    );
    assert_eq!(
        scanner::requirements(";; Package-Requires: ((emacs \"27.1\") websocket f)"),
        ["emacs \"27.1\"", "f", "websocket"]
    );
    assert_eq!(
        scanner::requirements(";; Package-Requires: ((emacs \"29.1\")\n;; (calfw \"2.0\"))"),
        ["calfw \"2.0\"", "emacs \"29.1\""]
    );
    assert_eq!(
        scanner::requirements(";; Package-Requires: (magit-section s.el foo+ @x2 (Dash-Fn \"2\"))"),
        ["@x2", "dash-fn \"2\"", "foo+", "magit-section", "s.el"]
    );
    assert_eq!(
        scanner::pkg_requirements("(define-package \"x\" \"1.2\" \"A pkg.\" '(a (b \"31.5\")))"),
        ["a", "b \"31.5\""]
    );
}

#[test]
fn requirements_come_from_the_header_comments_only() {
    let code = "(defconst x \";; Package-Requires: ((websocket \\\"1\\\"))\")\n";
    let after = ";; Package-Requires: ((websocket \"1\"))\n";
    assert!(scanner::requirements(&format!(";;; a.el --- A\n{code}")).is_empty());
    assert!(scanner::requirements(&format!(";;; a.el --- A\n;;; Code:\n{after}")).is_empty());
    assert_eq!(
        scanner::requirements(&format!(";;; a.el --- A\n{after};;; Code:\n")),
        ["websocket \"1\""]
    );
}

#[test]
fn advice_matches_melpazoid_patterns() {
    let text = GOOD.replace(
        "(provide 'sample)",
        "(when (not x) (ignore-errors (progn y)))\n(global-set-key \"a\" #'ignore)\n(provide 'sample)",
    );
    let advice = scanner::scan("sample.el", &text, "sample").unwrap().advice;
    for message in [
        "Avoid `ignore-errors` in production code; handle the root cause whenever possible",
        "No `progn` required under `ignore-errors`",
        "Don't set global bindings; create a global minor-mode map or instruct users in `;;; Commentary`.",
    ] {
        assert!(advice.contains(&melpazoid::slug(message)), "{message}: {advice:?}");
    }
    let ids: Vec<String> = melpazoid::advice().into_iter().map(|a| a.id).collect();
    assert!(advice.iter().all(|id| ids.contains(id)));
}

#[test]
fn scanner_ignores_data_comments_strings_and_characters() {
    let facts = scanner::scan(
        "sample.el",
        r#"
; (require 'cl)
"(provide 'wrong)" "escaped \" (require 'cl)"
'(require 'cl)
(quote (require 'cl))
[(require 'cl) (provide 'wrong)]
(defvar sample-data [(require 'cl) (provide 'wrong)])
[defun unrelated () nil]
?\( ?\) ?\; ?\" ?x ?\C-\M-a
?\^? ?\^\( ?\M-\^?
[?\C-c?\C-^] (eq ?\C-^ ?\M-^)
(defun sample-top () (defun unrelated () nil))
(define-obsolete-function-alias 'unrelated 'other "1")
(defvar unrelated)
(declare-function unrelated "other")
(when t (require 'real))
(provide (quote sample))
(cl-defmethod sample-method ((_ (eql \`))) nil)
`(,?\( ,?\) ,?\;)
"#,
        "sample",
    )
    .unwrap();
    assert_eq!(facts.requires, ["real"]);
    assert_eq!(facts.provides, ["sample"]);
    assert_eq!(facts.definitions, ["sample-data", "sample-top"]);
    assert!(facts.package_requires.is_empty());
    assert!(!facts.face_inherit_override);
}

#[test]
fn lexical_binding_only_on_first_line() {
    assert!(
        !scanner::scan(
            "sample.el",
            ";;; sample -*- lexical-binding: nil; -*-\n;; lexical-binding: t",
            "sample"
        )
        .unwrap()
        .lexical_binding
    );
}

#[test]
fn excludes_generated_and_tests() {
    for path in [
        "foo-pkg.el",
        "foo-autoloads.el",
        "test/foo.el",
        "pkg/tests/foo.el",
        "foo-test.el",
        "foo-tests.el",
        "repo/.dir-locals.el",
        "repo/.dir-locals-2.el",
        "repo/test.el",
        "repo/tests.el",
        "README",
    ] {
        assert!(!scanner::included(path, "sample"), "{path}");
    }
    assert!(scanner::included("lisp/test-helper.el", "sample"));
    for name in ["cursor-test", "toggle-test", "sample-tests"] {
        assert!(scanner::included(&format!("lisp/{name}.el"), name));
        assert!(!scanner::included(&format!("tests/{name}.el"), name));
        let package = archive::Package {
            key: format!("melpa/{name}"),
            name: name.into(),
            version: "1".into(),
            url: String::new(),
            kind: "single".into(),
        };
        let facts = archive::unpack(&package, GOOD.as_bytes()).unwrap();
        assert_eq!(facts.files.len(), 1);
        let mut package = package;
        package.kind = "tar".into();
        let facts = archive::unpack(
            &package,
            &tarball(&[(&format!("p/{name}.el"), GOOD)], false),
        )
        .unwrap();
        assert_eq!(facts.files.len(), 1);
    }
}

#[test]
fn parser_and_scanner_errors() {
    for text in [
        "(",
        "\"unterminated",
        ")",
        "(provide 'sample]",
        "[require 'cl)",
        "([)]",
        "[(])",
    ] {
        assert!(sexp::parse(text).is_err());
        assert!(scanner::scan("sample.el", text, "sample").is_err());
    }
    assert!(scanner::scan("README", "", "sample").is_err());
}

#[test]
fn archive_index_and_single_package() {
    let packages = archive::index("melpa", "https://example.org", r#"(1 (sample . [(20260101 42) nil "Summary" single ((:url . "https://example.org"))]) (other . [(1 2 3) nil "Summary" tar]))"#).unwrap();
    assert_eq!(packages[0].version, "20260101.42");
    assert_eq!(packages[0].url, "https://example.org/sample-20260101.42.el");
    let facts = archive::unpack(&packages[0], GOOD.as_bytes()).unwrap();
    assert!(failed(facts).is_empty());
    assert_eq!(archive::index("x", "x", "(1)").unwrap().len(), 0);
    for index in [
        "()",
        "(2)",
        "(1 (foo . []))",
        "(1 (../foo . [(1) nil \"x\" tar]))",
    ] {
        assert!(archive::index("x", "x", index).is_err());
    }
    assert!(archive::unpack(&packages[1], b"not a tar archive").is_err());
    assert!(archive::github("owner/emacs-sample.el").is_ok());
    assert!(archive::github("../sample").is_err());
    assert_eq!(
        archive::index(
            "melpa",
            "https://example.org",
            "(1 (@ . [(1) nil \"At\" single]))"
        )
        .unwrap()[0]
            .name,
        "@"
    );
}

fn tarball(files: &[(&str, &str)], gzip: bool) -> Vec<u8> {
    let mut builder = tar::Builder::new(Vec::new());
    for (name, text) in files {
        let mut header = tar::Header::new_gnu();
        header.set_size(text.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        builder
            .append_data(&mut header, name, text.as_bytes())
            .unwrap();
    }
    let bytes = builder.into_inner().unwrap();
    if gzip {
        use std::io::Write;
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(&bytes).unwrap();
        encoder.finish().unwrap()
    } else {
        bytes
    }
}

#[test]
fn tar_and_github_main_selection_license_and_exclusions() {
    let mut package = archive::github("owner/emacs-other.el").unwrap();
    let data = tarball(
        &[
            ("repo-HEAD/sample.el", GOOD),
            ("repo-HEAD/longer-name.el", GOOD),
            ("repo-HEAD/tests/broken.el", "("),
            ("repo-HEAD/sample-pkg.el", "("),
            ("repo-HEAD/examples/demo.el", "("),
            ("repo-HEAD/lisp/sample-more.el", GOOD),
            ("repo-HEAD/sample.elc", ""),
            ("repo-HEAD/LICENSE.md", "license"),
        ],
        true,
    );
    let facts = archive::unpack(&package, &data).unwrap();
    assert_eq!(facts.name, "sample");
    assert_eq!(facts.files.len(), 3);
    assert!(facts.has_license_file);
    assert!(!facts.repo_clean);
    package.name = "longer-name".into();
    assert_eq!(
        archive::unpack(&package, &data).unwrap().name,
        "longer-name"
    );
    package.kind = "tar".into();
    assert!(archive::unpack(&package, &tarball(&[], false)).is_err());
    assert!(archive::unpack(&package, &tarball(&[("p/sample.el", "(")], false)).is_err());
    let facts = archive::unpack(
        &package,
        &tarball(&[("p/sample.el", GOOD), ("p/README.md", "docs")], false),
    )
    .unwrap();
    assert!(facts.packaged_docs);
    assert!(!facts.has_license_file);
}

#[test]
fn reads_libraries_in_their_source_encodings() {
    let library = |coding: &str, text: &str| {
        GOOD.replacen("-*-", &format!("-*- coding: {coding};"), 1)
            .replace("(provide 'sample)", &format!("{text}\n(provide 'sample)"))
    };
    let single = archive::Package {
        key: "melpa/sample".into(),
        kind: "single".into(),
        ..archive::github("owner/sample").unwrap()
    };
    // The bytes of these characters include quotation marks, parentheses and a backslash.
    let jis = library("iso-2022-jp", "(list \"\x1b$BF|K\\!\"!(!)\x1b(B\")");
    let tar = archive::Package {
        kind: "tar".into(),
        ..single.clone()
    };
    for (package, bytes) in [
        (&single, jis.clone().into_bytes()),
        (&tar, tarball(&[("sample-1/sample.el", &jis)], false)),
    ] {
        let files = archive::files(package, &bytes).unwrap();
        assert_eq!(
            files.libraries[0].1,
            library("iso-2022-jp", "(list \"日本、；？\")")
        );
        sexp::parse(&files.libraries[0].1).unwrap();
        assert!(failed(archive::unpack(package, &bytes).unwrap()).is_empty());
    }
    for (coding, encoding, text) in [
        ("utf-8", encoding_rs::UTF_8, "日本、é"),
        ("euc-jp", encoding_rs::EUC_JP, "日本、"),
        ("shift_jis", encoding_rs::SHIFT_JIS, "表示"),
        ("latin-1", encoding_rs::WINDOWS_1252, "café"),
        ("undecided", encoding_rs::WINDOWS_1252, "café"),
    ] {
        let source = library(coding, &format!("(list \"{text}\")"));
        let files = archive::files(&single, &encoding.encode(&source).0).unwrap();
        assert_eq!(files.libraries[0].1, source, "{coding}");
        sexp::parse(&files.libraries[0].1).unwrap();
    }
}

#[test]
fn character_literals_preserve_syntax_state_and_detect_sharp_quote() {
    let snippet = "(list ?\\C-\" ?\\^\" ?\\C-; [?a?\"] \"(ignore-errors x)\")\n(mapcar 'car xs)\n(provide 'sample)";
    let text = GOOD.replace("(provide 'sample)", snippet);
    assert_eq!(single("sample.el", &text), ["sharp-quote"]);
    let facts = scanner::scan("sample.el", &text, "sample").unwrap();
    assert!(facts.missing_sharp_quote);
    assert!(
        !facts
            .advice
            .iter()
            .any(|id| id.starts_with("mz-avoid-ignore-errors")),
        "string inside code was misclassified as code: {:?}",
        facts.advice
    );
}

#[test]
fn gzip_decompression_enforces_hard_stream_size_limit() {
    use std::io::Write;

    let package = archive::github("owner/emacs-sample.el").unwrap();
    let mut raw_tar = tarball(&[("repo-HEAD/sample.el", GOOD)], false);
    // Append zero padding so expanded stream exceeds MAX_BYTES while compressed bytes stay tiny.
    raw_tar.resize(archive::MAX_BYTES + 4096, 0);
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    encoder.write_all(&raw_tar).unwrap();
    let compressed = encoder.finish().unwrap();
    assert!(compressed.len() < archive::MAX_BYTES / 16);

    let Err(err) = archive::unpack(&package, &compressed) else {
        panic!("zero-padded gzip stream over MAX_BYTES must fail");
    };
    assert!(
        err.to_string()
            .contains("expanded archive exceeds size limit"),
        "unexpected error: {err:#}"
    );
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum GeneratedToken {
    CharLiteral(&'static str),
    StringLiteral(&'static str),
    CommentLine(&'static str),
    Symbol(&'static str),
    AdjacentVector(&'static str),
    QuotedSymbol(&'static str),
}

struct SplitMix64(u64);

impl SplitMix64 {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    fn choose<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        let idx = (self.next_u64() as usize) % items.len();
        &items[idx]
    }
}

fn check_syntax_and_sexp_invariants(tokens: &[GeneratedToken]) -> Result<(), String> {
    use elispore_check::syntax::{self, State};

    let mut source = String::from("(list");
    // (start, end, expected_state)
    let mut expected_spans: Vec<(usize, usize, State)> = Vec::new();
    let mut expected_list_items = 1usize; // `list` atom itself

    for token in tokens {
        match token {
            GeneratedToken::CommentLine(body) => {
                source.push_str("\n;");
                let body_start = source.len();
                source.push_str(body);
                source.push('\n');
                let body_end = source.len();
                expected_spans.push((body_start, body_end, State::Comment));
            }
            GeneratedToken::StringLiteral(inner) => {
                source.push_str(" \"");
                let inner_start = source.len();
                source.push_str(inner);
                source.push('"');
                let close_end = source.len();
                expected_spans.push((inner_start, close_end, State::String));
                expected_list_items += 1;
            }
            GeneratedToken::CharLiteral(lit) => {
                source.push(' ');
                let start = source.len();
                source.push_str(lit);
                let end = source.len();
                expected_spans.push((start, end, State::Code));
                expected_list_items += 1;
            }
            GeneratedToken::Symbol(sym) => {
                source.push(' ');
                let start = source.len();
                source.push_str(sym);
                let end = source.len();
                expected_spans.push((start, end, State::Code));
                expected_list_items += 1;
            }
            GeneratedToken::AdjacentVector(vec_lit) => {
                source.push(' ');
                let start = source.len();
                source.push_str(vec_lit);
                let end = source.len();
                expected_spans.push((start, end, State::Code));
                expected_list_items += 1;
            }
            GeneratedToken::QuotedSymbol(qsym) => {
                source.push(' ');
                let start = source.len();
                source.push_str(qsym);
                let end = source.len();
                expected_spans.push((start, end, State::Code));
                expected_list_items += 1;
            }
        }
    }
    source.push_str(")\n");
    let sentinel = "(defun sample-sentinel (xs) (mapcar 'car xs))";
    let sentinel_start = source.len();
    source.push_str(sentinel);
    let sentinel_end = source.len();
    source.push('\n');
    expected_spans.push((sentinel_start, sentinel_end, State::Code));

    let states = syntax::states(&source);
    if states.len() != source.len() {
        return Err(format!(
            "states length {} != source length {}",
            states.len(),
            source.len()
        ));
    }
    for (start, end, expected) in expected_spans {
        for (offset, actual) in states[start..end].iter().copied().enumerate() {
            if actual != expected {
                return Err(format!(
                    "byte {} ({:?}) expected {expected:?}, got {actual:?} in:\n{source}",
                    start + offset,
                    &source[start..end]
                ));
            }
        }
    }
    let forms = sexp::parse(&source).map_err(|e| format!("sexp::parse failed: {e:#}\n{source}"))?;
    if forms.len() != 2 {
        return Err(format!("expected 2 top-level forms, got {}", forms.len()));
    }
    let first_items = forms[0]
        .list()
        .ok_or_else(|| "first form is not a list".to_owned())?;
    if first_items.len() != expected_list_items {
        return Err(format!(
            "expected {expected_list_items} list items, got {}",
            first_items.len()
        ));
    }
    let second_items = forms[1]
        .list()
        .ok_or_else(|| "sentinel form is not a list".to_owned())?;
    if second_items.get(1).and_then(sexp::Sexp::atom) != Some("sample-sentinel") {
        return Err("sentinel form head mismatch".to_owned());
    }
    Ok(())
}

fn shrink_tokens<F>(tokens: &[GeneratedToken], mut fails: F) -> Vec<GeneratedToken>
where
    F: FnMut(&[GeneratedToken]) -> bool,
{
    let mut current = tokens.to_vec();
    let mut chunk = current.len() / 2;
    while chunk > 0 {
        let mut i = 0;
        let mut reduced = false;
        while i + chunk <= current.len() {
            let mut candidate = current[..i].to_vec();
            candidate.extend_from_slice(&current[i + chunk..]);
            if fails(&candidate) {
                current = candidate;
                reduced = true;
            } else {
                i += chunk;
            }
        }
        if !reduced {
            chunk /= 2;
        } else {
            chunk = (current.len() / 2).max(if chunk > 1 { 1 } else { 0 });
        }
    }
    // Single-element pass for exact 1-minimal counterexample.
    let mut i = 0;
    while i < current.len() {
        let mut candidate = current.clone();
        candidate.remove(i);
        if fails(&candidate) {
            current = candidate;
        } else {
            i += 1;
        }
    }
    current
}

#[test]
fn property_syntax_and_sexp_remain_consistent_across_seeded_programs() {
    const CHAR_LITS: &[&str] = &[
        "?a",
        "?;",
        "?\"",
        "?(",
        "?)",
        "?[",
        "?]",
        "?\\\\",
        "?\\\"",
        "?\\;",
        "?\\C-\"",
        "?\\C-;",
        "?\\M-\"",
        "?\\S-;",
        "?\\H-\"",
        "?\\A-;",
        "?\\s-\"",
        "?\\^\"",
        "?\\^;",
        "?\\^\\(",
        "?\\C-\\\"",
        "?\\M-\\^\"",
        "?\\x22",
        "?\\u0022",
        "?\\U0000003b",
        "?\\042",
    ];
    const STR_INNERS: &[&str] = &[
        "",
        "plain",
        "a\\\"b;c(d)[e]",
        "(ignore-errors x)",
        "\\\\",
        "?\\C-\\\" ; not comment",
    ];
    const COMMENTS: &[&str] = &[
        " simple comment",
        " \"unterminated quote in comment",
        " (require 'cl) [?a?\"]",
        " ?\\C-\"",
    ];
    const SYMBOLS: &[&str] = &["foo", "foo?", "bar-baz?", "a\\?b", "\\?quoted"];
    const ADJACENT_VECS: &[&str] = &["[?a?\"]", "[?\\C-\"?\\^;]", "[?\\\\?\"?;]"];
    const QUOTED: &[&str] = &["'alpha", "#'car", "`(x ,y)"];

    for seed in 0u64..256 {
        let mut rng = SplitMix64(0x5eed_cafe_0000_0000 ^ seed);
        let len = 1 + (rng.next_u64() as usize % 32);
        let mut tokens = Vec::with_capacity(len);
        for _ in 0..len {
            let token = match rng.next_u64() % 6 {
                0 => GeneratedToken::CharLiteral(rng.choose(CHAR_LITS)),
                1 => GeneratedToken::StringLiteral(rng.choose(STR_INNERS)),
                2 => GeneratedToken::CommentLine(rng.choose(COMMENTS)),
                3 => GeneratedToken::Symbol(rng.choose(SYMBOLS)),
                4 => GeneratedToken::AdjacentVector(rng.choose(ADJACENT_VECS)),
                _ => GeneratedToken::QuotedSymbol(rng.choose(QUOTED)),
            };
            tokens.push(token);
        }
        if let Err(err) = check_syntax_and_sexp_invariants(&tokens) {
            let minimal = shrink_tokens(&tokens, |candidate| {
                check_syntax_and_sexp_invariants(candidate).is_err()
            });
            let minimal_err = check_syntax_and_sexp_invariants(&minimal).unwrap_err();
            panic!(
                "property failed at seed={seed:#x}\nminimal counterexample: {minimal:?}\nreason: {minimal_err}\ninitial reason: {err}"
            );
        }
    }

    // Verify shrinker reduces a multi-token sequence down to the exact minimal failing token.
    let sample = vec![
        GeneratedToken::Symbol("foo"),
        GeneratedToken::CharLiteral("?\\C-\""),
        GeneratedToken::StringLiteral("plain"),
        GeneratedToken::AdjacentVector("[?a?\"]"),
    ];
    let shrunk = shrink_tokens(&sample, |candidate| {
        candidate.contains(&GeneratedToken::AdjacentVector("[?a?\"]"))
    });
    assert_eq!(shrunk, vec![GeneratedToken::AdjacentVector("[?a?\"]")]);
}
