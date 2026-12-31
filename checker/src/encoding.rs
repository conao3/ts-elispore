//! Decode Emacs Lisp source files, which name their encoding as an Emacs coding system.

use encoding_rs::*;
use regex::bytes::Regex;
use std::sync::LazyLock;

/// Emacs reads the `Local Variables:` list from the end of a file.
const LOCAL_VARIABLES_BYTES: usize = 3000;

static FILE_LINE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?-u)-\*-.*?\bcoding:[ \t]*([\w.-]+)").unwrap());
static LOCAL_VARIABLES: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?-u)Local Variables:(?s:.*?)\bcoding:[ \t]*([\w.-]+)").unwrap());

/// The text of a source file. UTF-8 needs no declaration, except that ISO-2022 text consists of
/// ASCII bytes and is recognized by its escape sequences. Other text has the declared encoding.
/// Without one, text with UTF-8 characters keeps them, and the rest is read as Windows-1252.
pub fn decode(bytes: &[u8]) -> String {
    let declared = coding_system(bytes);
    let utf8 = declared
        .as_deref()
        .is_some_and(|name| name.contains("utf-8"));
    if bytes.is_ascii() && !utf8 && is_iso_2022(bytes) {
        return decode_iso_2022(bytes);
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_owned();
    }
    if let Some(encoding) = declared.as_deref().and_then(encoding) {
        return encoding.decode_without_bom_handling(bytes).0.into_owned();
    }
    let text = String::from_utf8_lossy(bytes);
    if text
        .chars()
        .any(|c| !c.is_ascii() && c != char::REPLACEMENT_CHARACTER)
    {
        return text.into_owned();
    }
    WINDOWS_1252
        .decode_without_bom_handling(bytes)
        .0
        .into_owned()
}

/// The `coding:` value of the first two lines or the local variables, without its end-of-line type.
fn coding_system(bytes: &[u8]) -> Option<String> {
    let tail = &bytes[bytes.len().saturating_sub(LOCAL_VARIABLES_BYTES)..];
    let found = bytes
        .split(|byte| *byte == b'\n')
        .take(2)
        .find_map(|line| FILE_LINE.captures(line))
        .or_else(|| LOCAL_VARIABLES.captures(tail))?;
    let name = String::from_utf8_lossy(&found[1]).to_ascii_lowercase();
    // `-*-coding:euc-jp-*-` needs no space before the closing mark.
    let name = name.trim_end_matches('-');
    let name = ["-unix", "-dos", "-mac"]
        .iter()
        .find_map(|end| name.strip_suffix(end))
        .unwrap_or(name);
    Some(name.to_owned())
}

/// The encoding of an Emacs coding system whose ASCII bytes stand for themselves.
fn encoding(coding_system: &str) -> Option<&'static Encoding> {
    let encoding = match coding_system {
        name if name.contains("utf-8") => UTF_8,
        "euc-japan" | "euc-japan-1990" | "japanese-iso-8bit" | "euc-jisx0213" | "euc-jis-2004" => {
            EUC_JP
        }
        "japanese-shift-jis"
        | "shift_jis-2004"
        | "japanese-shift-jis-2004"
        | "cp932"
        | "japanese-cp932" => SHIFT_JIS,
        "euc-korea" | "korean-iso-8bit" | "cp949" | "korean-cp949" => EUC_KR,
        "euc-cn" | "euc-china" | "chinese-iso-8bit" | "cn-gb" | "cn-gb-2312" | "chinese-gbk"
        | "cp936" | "chinese-gb18030" => GB18030,
        "chinese-big5" | "cp950" => BIG5,
        name => match name.trim_start_matches("iso-") {
            "latin-1" => WINDOWS_1252,
            "latin-2" => ISO_8859_2,
            "latin-3" => ISO_8859_3,
            "latin-4" => ISO_8859_4,
            "latin-5" => WINDOWS_1254,
            "latin-6" => ISO_8859_10,
            "latin-7" => ISO_8859_13,
            "latin-8" => ISO_8859_14,
            "latin-9" | "latin-0" => ISO_8859_15,
            "latin-10" => ISO_8859_16,
            _ => Encoding::for_label(name.as_bytes())?,
        },
    };
    encoding.is_ascii_compatible().then_some(encoding)
}

/// A character set that an ISO-2022 escape sequence selects.
#[derive(Clone, Copy)]
enum Charset {
    Ascii,
    /// Sets that are the upper half of an encoding, after a prefix byte in some of them.
    High {
        encoding: &'static Encoding,
        prefix: Option<u8>,
        width: usize,
    },
    /// Sets without a decoder, by the number of bytes of a character.
    Unknown(usize),
}

impl Charset {
    fn high(encoding: &'static Encoding, width: usize) -> Self {
        Self::High {
            encoding,
            prefix: None,
            width,
        }
    }

    /// The first character of `bytes` and its length. Spaces and controls belong to every set.
    fn read(self, bytes: &[u8], out: &mut String) -> usize {
        let graphic = |byte: &u8| (0x21..=0x7e).contains(byte);
        let (width, decoder) = match self {
            Self::High {
                encoding,
                prefix,
                width,
            } if graphic(&bytes[0]) => (width, Some((encoding, prefix))),
            Self::Unknown(width) if graphic(&bytes[0]) => (width, None),
            _ => {
                out.push(bytes[0] as char);
                return 1;
            }
        };
        let length = bytes.iter().take(width).take_while(|b| graphic(b)).count();
        match decoder {
            Some((encoding, prefix)) if length == width => {
                let character: Vec<u8> = prefix
                    .into_iter()
                    .chain(bytes[..width].iter().map(|byte| byte | 0x80))
                    .collect();
                out.push_str(&encoding.decode_without_bom_handling(&character).0);
            }
            _ => out.push(char::REPLACEMENT_CHARACTER),
        }
        length
    }
}

/// The part of the ISO-2022 state that an escape sequence changes.
enum Escape {
    /// The set of the following text.
    G0(Charset),
    /// The set of the characters after `ESC N`.
    G2(Charset),
    /// Sets that need shift codes, which 7-bit source files do not use.
    Other,
}

/// The escape sequence at the start of `bytes`, and its length.
fn escape(bytes: &[u8]) -> Option<(Escape, usize)> {
    let double = |last: u8| match last {
        // The first plane of JIS X 0213 (`O` and `Q`) extends JIS X 0208.
        b'@' | b'B' | b'O' | b'Q' => Charset::high(EUC_JP, 2),
        b'A' => Charset::high(GBK, 2),
        b'C' => Charset::high(EUC_KR, 2),
        b'D' => Charset::High {
            encoding: EUC_JP,
            prefix: Some(0x8f),
            width: 2,
        },
        _ => Charset::Unknown(2),
    };
    let single = |last: u8| match last {
        b'B' | b'J' => Charset::Ascii,
        b'I' => Charset::High {
            encoding: EUC_JP,
            prefix: Some(0x8e),
            width: 1,
        },
        _ => Charset::Unknown(1),
    };
    let latin = |last: u8| {
        let encoding = match last {
            b'A' => WINDOWS_1252,
            b'B' => ISO_8859_2,
            b'C' => ISO_8859_3,
            b'D' => ISO_8859_4,
            b'F' => ISO_8859_7,
            b'G' => ISO_8859_6,
            b'H' => ISO_8859_8,
            b'L' => ISO_8859_5,
            b'M' => WINDOWS_1254,
            b'T' => WINDOWS_874,
            b'b' => ISO_8859_15,
            _ => return Charset::Unknown(1),
        };
        Charset::high(encoding, 1)
    };
    let last = |index: usize| bytes.get(index).filter(|b| (0x30..=0x7e).contains(*b));
    if bytes.first() != Some(&0x1b) {
        return None;
    }
    Some(match *bytes.get(1)? {
        b'$' => match *bytes.get(2)? {
            set @ (b'@' | b'A' | b'B') => (Escape::G0(double(set)), 3),
            b'(' => (Escape::G0(double(*last(3)?)), 4),
            b'*' => (Escape::G2(double(*last(3)?)), 4),
            b')' | b'+' => (last(3).map(|_| Escape::Other)?, 4),
            _ => return None,
        },
        b'(' => (Escape::G0(single(*last(2)?)), 3),
        // Emacs selects sets of 96 characters for the following text with a comma.
        b',' => (Escape::G0(latin(*last(2)?)), 3),
        b'.' => (Escape::G2(latin(*last(2)?)), 3),
        b')' | b'-' => (last(2).map(|_| Escape::Other)?, 3),
        _ => return None,
    })
}

/// Whether some escape sequence selects a known set besides ASCII.
fn is_iso_2022(bytes: &[u8]) -> bool {
    (0..bytes.len()).any(|index| {
        matches!(
            escape(&bytes[index..]),
            Some((Escape::G0(Charset::High { .. }), _))
        )
    })
}

/// Decode the 7-bit ISO-2022 coding systems of Emacs, which include ISO-2022-JP. Unlike the
/// ISO-2022-JP decoder of encoding_rs, this reads the Chinese, Korean and Latin sets, whose bytes
/// would otherwise look like parentheses and quotation marks.
fn decode_iso_2022(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len());
    let mut g0 = Charset::Ascii;
    let mut g2 = Charset::Unknown(1);
    let mut index = 0;
    while index < bytes.len() {
        let rest = &bytes[index..];
        index += if let Some((change, length)) = escape(rest) {
            match change {
                Escape::G0(charset) => g0 = charset,
                Escape::G2(charset) => g2 = charset,
                Escape::Other => {}
            }
            length
        } else if rest.len() > 2 && rest.starts_with(b"\x1bN") {
            2 + g2.read(&rest[2..], &mut out)
        } else {
            g0.read(rest, &mut out)
        };
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_utf8_and_plain_escape_characters() {
        assert_eq!(decode("(a \"日本語 é\")".as_bytes()), "(a \"日本語 é\")");
        let terminal = b"(send \"\x1b[0m\x1b(0lqk\x1b(B\")";
        assert_eq!(decode(terminal).as_bytes(), terminal);
        let declared = b";; -*- coding: utf-8 -*-\n(send \"\x1b$B!\"\")";
        assert_eq!(decode(declared).as_bytes(), declared);
    }

    #[test]
    fn decodes_iso_2022_jp_by_its_escape_sequences() {
        assert_eq!(
            decode(b"(a \"\x1b$BF|K\\8l!\"!(\x1b(B\" b)\n"),
            "(a \"日本語、；\" b)\n"
        );
        assert_eq!(decode(b"\x1b$@F|K\\\x1b(J \x1b(I1\x1b(B."), "日本 ｱ.");
        // A line that ends inside a character keeps the next line.
        assert_eq!(decode(b"\x1b$BF|K\n8l\x1b(B"), "日\u{fffd}\n語");
    }

    #[test]
    fn decodes_the_other_sets_of_iso_2022() {
        assert_eq!(decode(b"\x1b$AVPND\x1b(B \x1b$(CGQ\x1b(B"), "中文 한");
        assert_eq!(decode(b"\x1b$(D0!\x1b(B"), "丂");
        assert_eq!(decode(b"\x1b$BF|\x1b(B\x1b$(G(\"\x1b(B)"), "日\u{fffd})");
        assert_eq!(decode(b"\x1b,A(i\x1b(B \x1b.A\x1bNib"), "¨é éb");
    }

    #[test]
    fn decodes_declared_encodings() {
        let japanese = "(a \"日本語、表示\")";
        for (names, encoding) in [
            (
                ["euc-jp", "euc-japan-unix", "Japanese-iso-8bit-dos"],
                EUC_JP,
            ),
            (["shift_jis", "sjis", "japanese-shift-jis-mac"], SHIFT_JIS),
        ] {
            for name in names {
                let text = format!(";;; a.el --- A  -*- mode: x; coding: {name}; -*-\n{japanese}");
                assert_eq!(decode(&encoding.encode(&text).0), text, "{name}");
            }
        }
        let text = format!("{japanese}\n;; Local Variables:\n;; coding: euc-jp\n;; End:\n");
        assert_eq!(decode(&EUC_JP.encode(&text).0), text);
        let text = "#!emacs\n;; -*- coding: iso-latin-2 -*-\nłódź";
        assert_eq!(decode(&ISO_8859_2.encode(text).0), text);
        let text = ";; -*-coding:euc-kr-*-\n한국어";
        assert_eq!(decode(&EUC_KR.encode(text).0), text);
    }

    #[test]
    fn reads_undeclared_text_as_utf8_or_windows_1252() {
        assert_eq!(decode(b"(a \"caf\xe9 \x93x\x94\")"), "(a \"café “x”\")");
        assert_eq!(decode(b"\xc3\xa9 \xe9"), "é \u{fffd}");
        for name in ["iso-2022-cn", "utf-16", "no-conversion", "undecided"] {
            let text = format!(";; -*- coding: {name} -*-\ncafé");
            assert_eq!(decode(&WINDOWS_1252.encode(&text).0), text, "{name}");
        }
    }
}
