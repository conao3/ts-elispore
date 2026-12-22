#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Code,
    Comment,
    String,
}

fn symbol_char(c: char) -> bool {
    c.is_alphanumeric() || "-_+*/<>=!?$%&:^~.@".contains(c)
}

/// Consumes an Emacs Lisp character literal body right after the leading `?`,
/// including chained modifier escapes (`\C-`, `\M-`, `\S-`, `\H-`, `\A-`, `\s-`, `\^`)
/// and hex/unicode/octal escapes (`\x`, `\u`, `\U`, `\0`..`\7`).
/// Returns the number of UTF-8 bytes consumed from `chars`.
pub fn consume_char_literal(chars: &mut std::iter::Peekable<std::str::Chars<'_>>) -> usize {
    let Some(first) = chars.next() else {
        return 0;
    };
    let mut consumed = first.len_utf8();
    if first != '\\' {
        return consumed;
    }
    while let Some(c) = chars.next() {
        consumed += c.len_utf8();
        match c {
            'C' | 'M' | 'S' | 'H' | 'A' | 's' if chars.peek() == Some(&'-') => {
                let dash = chars.next().unwrap();
                consumed += dash.len_utf8();
                if chars.peek() == Some(&'\\') {
                    let slash = chars.next().unwrap();
                    consumed += slash.len_utf8();
                    continue;
                }
                if let Some(target) = chars.next() {
                    consumed += target.len_utf8();
                }
                break;
            }
            '^' => {
                if chars.peek() == Some(&'\\') {
                    let slash = chars.next().unwrap();
                    consumed += slash.len_utf8();
                    continue;
                }
                if let Some(target) = chars.next() {
                    consumed += target.len_utf8();
                }
                break;
            }
            'x' => {
                while let Some(&d) = chars.peek() {
                    if !d.is_ascii_hexdigit() {
                        break;
                    }
                    chars.next();
                    consumed += d.len_utf8();
                }
                break;
            }
            'u' => {
                for _ in 0..4 {
                    let Some(&d) = chars.peek() else {
                        break;
                    };
                    if !d.is_ascii_hexdigit() {
                        break;
                    }
                    chars.next();
                    consumed += d.len_utf8();
                }
                break;
            }
            'U' => {
                for _ in 0..8 {
                    let Some(&d) = chars.peek() else {
                        break;
                    };
                    if !d.is_ascii_hexdigit() {
                        break;
                    }
                    chars.next();
                    consumed += d.len_utf8();
                }
                break;
            }
            '0'..='7' => {
                while let Some(&d) = chars.peek() {
                    if !matches!(d, '0'..='7') {
                        break;
                    }
                    chars.next();
                    consumed += d.len_utf8();
                }
                break;
            }
            _ => break,
        }
    }
    consumed
}

pub fn states(text: &str) -> Vec<State> {
    let mut out = vec![State::Code; text.len()];
    let mut chars = text.chars().peekable();
    let mut state = State::Code;
    let mut previous: Option<char> = None;
    let mut pos = 0;
    while let Some(c) = chars.next() {
        let len = c.len_utf8();
        out[pos..pos + len].fill(state);
        pos += len;
        match state {
            State::Comment => {
                if c == '\n' {
                    state = State::Code;
                }
                previous = Some(c);
            }
            State::String => {
                match c {
                    '\\' => {
                        if let Some(d) = chars.next() {
                            let dlen = d.len_utf8();
                            out[pos..pos + dlen].fill(State::String);
                            pos += dlen;
                        }
                    }
                    '"' => state = State::Code,
                    _ => {}
                }
                previous = None;
            }
            State::Code => match c {
                ';' => {
                    state = State::Comment;
                    previous = None;
                }
                '"' => {
                    state = State::String;
                    previous = None;
                }
                '\\' => {
                    if let Some(d) = chars.next() {
                        let dlen = d.len_utf8();
                        out[pos..pos + dlen].fill(State::Code);
                        pos += dlen;
                    }
                    // An escaped character in code is always part of a symbol.
                    previous = Some('a');
                }
                '?' if !previous.is_some_and(symbol_char) => {
                    let consumed = consume_char_literal(&mut chars);
                    out[pos..pos + consumed].fill(State::Code);
                    pos += consumed;
                    previous = None;
                }
                _ => {
                    previous = Some(c);
                }
            },
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str, needle: &str) -> State {
        states(text)[text.find(needle).unwrap()]
    }

    #[test]
    fn comments_strings_and_characters() {
        let text = "(a \"x;y\" ?\\\" ?; b) ; (c\n(d \"e\\\"f\")";
        assert_eq!(at(text, "(a"), State::Code);
        assert_eq!(at(text, "x;y"), State::String);
        assert_eq!(at(text, "b)"), State::Code);
        assert_eq!(at(text, "(c"), State::Comment);
        assert_eq!(at(text, "(d"), State::Code);
        assert_eq!(at(text, "f\""), State::String);
        assert_eq!(at(text, "\"e"), State::Code);
    }

    #[test]
    fn question_mark_inside_symbols() {
        let text = "(foo? \"s\")";
        assert_eq!(at(text, "s\""), State::String);
    }

    #[test]
    fn modifier_and_adjacent_character_literals_do_not_invert_states() {
        let text = "(list ?\\C-\" ?\\^\" ?\\C-; [?a?\"] ?\\x22 ?\\u0022 ?\\U0000003b ?\\042 \"(ignore-errors x)\")\n; comment after\n(mapcar 'car xs)";
        assert_eq!(at(text, "(ignore-errors x)"), State::String);
        assert_eq!(at(text, "comment after"), State::Comment);
        assert_eq!(at(text, "(mapcar 'car xs)"), State::Code);
        assert_eq!(at(text, "'car"), State::Code);
    }
}
