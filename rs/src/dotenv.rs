//! What bun loads from the `.env` files of the current directory before the
//! program's first line: those variables are in `process.env` for the
//! JavaScript, and every program it starts (git, the browser opener, the
//! update check) inherits them.
//!
//! This is bun's own loader, src/dotenv/env_loader.rs, which is the same in
//! every release from bun 1.4.0 to 1.4.5 (`Parser`, `load_default_files`,
//! `load_env_file`), carried over line by line; rs/src/compare.rs runs bun
//! beside some thousands of generated files and compares every variable.
//!
//! - The files, by `BUN_ENV`, else `NODE_ENV`, of the environment bun was
//!   started with: "production" loads `.env.production.local`, `.env.local`,
//!   `.env.production` and `.env`; "test" `.env.test.local`, `.env.test` and
//!   `.env`; anything else `.env.development.local`, `.env.local`,
//!   `.env.development` and `.env`. A file is loaded when a name of the
//!   directory's listing, lower-cased (ASCII), is the file's name, and the
//!   file then opens: so `.ENV` is `.env` where the file system ignores case
//!   (macOS) and nothing where it does not.
//! - A variable that is set (even to nothing) keeps its value, and so does
//!   one an earlier file defined; within one file a later line wins.
//! - The syntax: `KEY=value` and `KEY: value`, `export KEY=…`, keys of
//!   `[A-Za-z0-9_.-]`, blanks (line ends included) between a key and its
//!   `=`, values quoted with `"`, `'` or a backtick over several lines (in
//!   `"…"`, `\n` and `\r` are line ends; CR LF is LF), `#` ending an
//!   unquoted value, a BOM, and `$NAME`, `${NAME}`, `${NAME:-default}` and
//!   `\$` expanded once the file is read, left to right.
//! - On Windows names compare without regard to ASCII case.
//!
//! What this does not reproduce is a `HandBack`: a file that cannot be read,
//! one that is not a regular file on Windows (where opening a directory fails
//! differently), a directory that cannot be listed, and values that are not
//! UTF-8 or hold a NUL (`process.env` holds text; a NUL cannot be passed on).

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use crate::HandBack;

/// `DotEnvFileSuffix`
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Suffix {
    Development,
    Production,
    Test,
}

impl Suffix {
    /// `get_node_env()`: `BUN_ENV`, else `NODE_ENV`, set even to nothing.
    pub fn of(bun_env: Option<&[u8]>, node_env: Option<&[u8]>) -> Suffix {
        match bun_env.or(node_env) {
            Some(b"production") => Suffix::Production,
            Some(b"test") => Suffix::Test,
            _ => Suffix::Development,
        }
    }

    /// `load_default_files`: the order bun loads them in; the first to define
    /// a variable wins.
    pub fn files(self) -> &'static [&'static str] {
        match self {
            Suffix::Development => &[".env.development.local", ".env.local", ".env.development", ".env"],
            Suffix::Production => &[".env.production.local", ".env.local", ".env.production", ".env"],
            Suffix::Test => &[".env.test.local", ".env.test", ".env"],
        }
    }
}

/// bun's `Map`: the environment, in the order the names were first put in.
/// On Windows a name is found whatever the case of its ASCII letters, and
/// keeps the spelling it was first put in with.
pub struct Map {
    names: Vec<Vec<u8>>,
    values: Vec<Vec<u8>>,
    index: HashMap<Vec<u8>, usize>,
    fold: bool,
}

impl Map {
    pub fn new(fold: bool) -> Map {
        Map { names: Vec::new(), values: Vec::new(), index: HashMap::new(), fold }
    }

    fn key(&self, name: &[u8]) -> Vec<u8> {
        if self.fold {
            name.to_ascii_lowercase()
        } else {
            name.to_vec()
        }
    }

    pub fn len(&self) -> usize {
        self.names.len()
    }

    pub fn get(&self, name: &[u8]) -> Option<&[u8]> {
        self.index.get(&self.key(name)).map(|&at| self.values[at].as_slice())
    }

    /// The entry of `name`, and whether it was there already.
    fn get_or_put(&mut self, name: &[u8]) -> (usize, bool) {
        let key = self.key(name);
        if let Some(&at) = self.index.get(&key) {
            return (at, true);
        }
        self.names.push(name.to_vec());
        self.values.push(Vec::new());
        self.index.insert(key, self.names.len() - 1);
        (self.names.len() - 1, false)
    }

    /// `put`, as `load_process` does with each variable of the environment.
    pub fn put(&mut self, name: &[u8], value: &[u8]) {
        let (at, _) = self.get_or_put(name);
        self.values[at] = value.to_vec();
    }

    /// The entries from `from` on, as (name, value).
    pub fn entries_from(&self, from: usize) -> impl Iterator<Item = (&[u8], &[u8])> {
        (from..self.names.len()).map(|at| (self.names[at].as_slice(), self.values[at].as_slice()))
    }
}

/// `WHITESPACE_CHARS`
fn whitespace(byte: u8) -> bool {
    matches!(byte, b'\t' | b'\x0b' | b'\x0c' | b' ' | b'\n' | b'\r')
}

fn key_byte(byte: u8) -> bool {
    matches!(byte, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'-' | b'.')
}

/// `strings::trim(text, WHITESPACE_CHARS)`
fn trim(text: &[u8]) -> &[u8] {
    let start = text.iter().position(|&b| !whitespace(b)).unwrap_or(text.len());
    let end = text.iter().rposition(|&b| !whitespace(b)).map_or(start, |at| at + 1);
    &text[start..end]
}

/// bun's `Parser`, for a file loaded by default (not `IS_PROCESS`, no
/// override, with expansion).
struct Parser<'a> {
    pos: usize,
    src: &'a [u8],
}

impl<'a> Parser<'a> {
    fn skip_line(&mut self) {
        match self.src[self.pos..].iter().position(|&b| b == b'\n' || b == b'\r') {
            Some(at) => self.pos += at + 1,
            None => self.pos = self.src.len(),
        }
    }

    fn skip_whitespaces(&mut self) {
        while self.pos < self.src.len() && whitespace(self.src[self.pos]) {
            self.pos += 1;
        }
    }

    fn parse_key(&mut self, check_export: bool) -> Option<&'a [u8]> {
        if check_export {
            self.skip_whitespaces();
        }
        let src = self.src;
        let start = self.pos;
        let mut end = start;
        while end < src.len() && key_byte(src[end]) {
            end += 1;
        }
        if end < src.len() && start < end {
            self.pos = end;
            self.skip_whitespaces();
            if self.pos < src.len() {
                if check_export && end < self.pos && &src[start..end] == b"export" {
                    if let Some(key) = self.parse_key(false) {
                        return Some(key);
                    }
                }
                match src[self.pos] {
                    b'=' => {
                        self.pos += 1;
                        return Some(&src[start..end]);
                    }
                    b':' => {
                        let next = self.pos + 1;
                        if next < src.len() && whitespace(src[next]) {
                            self.pos += 2;
                            return Some(&src[start..end]);
                        }
                    }
                    _ => {}
                }
            }
        }
        self.pos = start;
        None
    }

    /// The quoted value with its quotes, its escapes and line ends read;
    /// `None` when the quote is not closed.
    fn parse_quoted(&mut self, quote: u8) -> Option<Vec<u8>> {
        let src = self.src;
        let start = self.pos;
        let mut end = start + 1;
        while end < src.len() {
            match src[end] {
                b'\\' => end += 1,
                q if q == quote => {
                    end += 1;
                    // The first closing quote ends the value; the rest of
                    // the line is dropped.
                    self.pos = end;
                    self.skip_line();
                    let mut value = Vec::with_capacity(end - start);
                    let mut i = start;
                    while i < end {
                        match src[i] {
                            b'\\' if quote == b'"' => {
                                match src[i + 1] {
                                    b'n' => value.push(b'\n'),
                                    b'r' => value.push(b'\r'),
                                    _ => value.extend_from_slice(&src[i..i + 2]),
                                }
                                i += 2;
                            }
                            b'\\' => {
                                value.push(b'\\');
                                i += 1;
                            }
                            b'\r' => {
                                i += 1;
                                if i >= end || src[i] != b'\n' {
                                    value.push(b'\n');
                                }
                            }
                            byte => {
                                value.push(byte);
                                i += 1;
                            }
                        }
                    }
                    return Some(value);
                }
                _ => {}
            }
            end += 1;
        }
        None
    }

    fn parse_value(&mut self) -> Vec<u8> {
        let src = self.src;
        let start = self.pos;
        self.skip_whitespaces();
        if self.pos >= src.len() {
            return Vec::new();
        }
        if let quote @ (b'`' | b'"' | b'\'') = src[self.pos] {
            if let Some(value) = self.parse_quoted(quote) {
                return value[1..value.len() - 1].to_vec();
            }
        }
        let mut end = start;
        while end < src.len() && !matches!(src[end], b'#' | b'\r' | b'\n') {
            end += 1;
        }
        self.pos = end;
        trim(&src[start..end]).to_vec()
    }

    /// `parse::<false, false, true>`: into `map`, then expanded.
    fn parse(&mut self, map: &mut Map) {
        let count = map.len();
        while self.pos < self.src.len() {
            let Some(key) = self.parse_key(true) else {
                self.skip_line();
                continue;
            };
            let value = self.parse_value();
            let (at, found) = map.get_or_put(key);
            // Set before this file: kept. Earlier in this file: replaced.
            if found && at < count {
                continue;
            }
            map.values[at] = value;
        }
        for at in count..map.len() {
            let current = map.values[at].clone();
            if let Some(expanded) = expand_value(map, &current) {
                map.values[at] = expanded;
            }
        }
    }
}

fn expand_value(map: &Map, value: &[u8]) -> Option<Vec<u8>> {
    if value.len() < 2 {
        return None;
    }
    let mut out = Vec::new();
    expand_into(map, value, &mut out, 0).then_some(out)
}

fn ident(byte: u8) -> bool {
    matches!(byte, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_')
}

/// Left to right, `$NAME`, `${NAME}`, `${NAME:-default}` (the default
/// expanded in its turn) and `\$`. Whether anything was expanded.
fn expand_into(map: &Map, value: &[u8], out: &mut Vec<u8>, depth: u8) -> bool {
    let mut pos = 0;
    let mut changed = false;
    while pos < value.len() {
        let byte = value[pos];
        if byte == b'\\' && value.get(pos + 1) == Some(&b'$') {
            out.push(b'$');
            pos += 2;
            changed = true;
            continue;
        }
        if byte != b'$' || pos + 1 >= value.len() {
            out.push(byte);
            pos += 1;
            continue;
        }
        let next = value[pos + 1];
        if next == b'{' {
            let inner_start = pos + 2;
            let close = {
                let mut i = inner_start;
                let mut nest = 1usize;
                loop {
                    if i >= value.len() {
                        break None;
                    }
                    match value[i] {
                        b'\\' if i + 1 < value.len() => i += 2,
                        b'$' if value.get(i + 1) == Some(&b'{') => {
                            nest += 1;
                            i += 2;
                        }
                        b'}' => {
                            nest -= 1;
                            if nest == 0 {
                                break Some(i);
                            }
                            i += 1;
                        }
                        _ => i += 1,
                    }
                }
            };
            let Some(close) = close else {
                out.extend_from_slice(&value[pos..]);
                pos = value.len();
                continue;
            };
            changed = true;
            let inner = &value[inner_start..close];
            let key_end = inner.iter().position(|&c| !ident(c)).unwrap_or(inner.len());
            let (key, rest) = inner.split_at(key_end);
            if rest.is_empty() {
                if let Some(found) = map.get(key) {
                    out.extend_from_slice(found);
                }
            } else if let Some(default) = rest.strip_prefix(b":-") {
                if let Some(found) = map.get(key) {
                    out.extend_from_slice(found);
                } else if depth < 200 {
                    expand_into(map, default, out, depth + 1);
                } else {
                    out.extend_from_slice(default);
                }
            } else {
                out.extend_from_slice(&value[pos..=close]);
            }
            pos = close + 1;
            continue;
        }
        if ident(next) {
            changed = true;
            let key_start = pos + 1;
            let mut k = key_start;
            while k < value.len() && ident(value[k]) {
                k += 1;
            }
            if let Some(found) = map.get(&value[key_start..k]) {
                out.extend_from_slice(found);
            }
            pos = k;
            continue;
        }
        out.push(b'$');
        pos += 1;
    }
    changed
}

/// Parses `content`, one file's bytes, into `map` as bun does.
pub fn parse_into(content: &[u8], map: &mut Map) {
    let src = content.strip_prefix(b"\xef\xbb\xbf").unwrap_or(content);
    Parser { pos: 0, src }.parse(map);
}

/// What bun adds to the environment `env` (as it was started with it) from
/// the `.env` files of `cwd`, in the order it adds them. `windows`: names
/// compare without regard to ASCII case, and a file that is not a regular
/// file goes back.
pub fn additions(cwd: &Path, env: &[(String, String)], windows: bool) -> Result<Vec<(String, String)>, HandBack> {
    let mut map = Map::new(windows);
    for (name, value) in env {
        if !name.is_empty() {
            map.put(name.as_bytes(), value.as_bytes());
        }
    }
    let before = map.len();
    let suffix = Suffix::of(map.get(b"BUN_ENV"), map.get(b"NODE_ENV"));
    // The resolver's listing of the directory, its names lower-cased.
    let listed: HashSet<Vec<u8>> = fs::read_dir(cwd)
        .map_err(|_| HandBack)?
        .map(|entry| entry.map(|entry| entry.file_name().as_encoded_bytes().to_ascii_lowercase()).map_err(|_| HandBack))
        .collect::<Result<_, _>>()?;
    for name in suffix.files() {
        if !listed.contains(name.as_bytes()) {
            continue;
        }
        let path = cwd.join(name);
        match fs::metadata(&path) {
            // A link to nothing, or `.ENV` where case counts: not opened.
            Err(err) if err.kind() == ErrorKind::NotFound => continue,
            Err(_) => return Err(HandBack),
            Ok(meta) if !meta.is_file() => {
                if windows {
                    return Err(HandBack);
                }
                // A directory, a FIFO, a socket, a device: skipped.
                continue;
            }
            Ok(_) => {
                let content = fs::read(&path).map_err(|_| HandBack)?;
                parse_into(&content, &mut map);
            }
        }
    }
    map.entries_from(before)
        .map(|(name, value)| {
            let name = String::from_utf8(name.to_vec()).map_err(|_| HandBack)?;
            let value = String::from_utf8(value.to_vec()).map_err(|_| HandBack)?;
            if value.contains('\0') {
                return Err(HandBack);
            }
            Ok((name, value))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(text: &str, env: &[(&str, &str)]) -> Vec<(String, String)> {
        let mut map = Map::new(false);
        for (name, value) in env {
            map.put(name.as_bytes(), value.as_bytes());
        }
        let before = map.len();
        parse_into(text.as_bytes(), &mut map);
        map.entries_from(before).map(|(k, v)| (String::from_utf8_lossy(k).into_owned(), String::from_utf8_lossy(v).into_owned())).collect()
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    // What bun 1.4.5 put into process.env for each (`bun -e` beside the file).
    #[test]
    fn lines_as_bun_reads_them() {
        assert_eq!(parsed("A=1\n  export B = 2 \r\nC: 3\n# D=4\n", &[]), pairs(&[("A", "1"), ("B", "2"), ("C", "3")]));
        assert_eq!(parsed("A=a#b\nB=\"x\" C=1\nD='q' # c\nE=`t`\n", &[]), pairs(&[("A", "a"), ("B", "x"), ("D", "q"), ("E", "t")]));
        assert_eq!(parsed("A=\"x\\ny\\r\\\"z\"\nB='a\\'b'\n", &[]), pairs(&[("A", "x\ny\r\\\"z"), ("B", "a\\'b")]));
        assert_eq!(parsed("A=\"multi\r\nline\rend\"\n", &[]), pairs(&[("A", "multi\nline\nend")]));
        assert_eq!(parsed("A=\"open\nB=2\n", &[]), pairs(&[("A", "\"open"), ("B", "2")]));
        assert_eq!(parsed("A\n=1\nexport\nB=2\nexport =3\n", &[]), pairs(&[("A", "1"), ("B", "2"), ("export", "3")]));
        assert_eq!(parsed("A:\nB=1\n", &[]), pairs(&[("A", "B=1")]));
        assert_eq!(parsed("A=\n\"q\"\n", &[]), pairs(&[("A", "q")]));
        assert_eq!(parsed("A=1\nA=2\nSET=x\n", &[("SET", "s")]), pairs(&[("A", "2")]));
        assert_eq!(parsed("\u{feff}A=1", &[]), pairs(&[("A", "1")]));
    }

    #[test]
    fn expansion_as_bun_does_it() {
        let env = [("H", "/h"), ("E", "")];
        assert_eq!(parsed("A=$H/x\nB=${H}y\nC=${NOPE:-d$H}\nD=${E:-d}\nE2=\\$H\nF=$\nG=$-\n", &env), pairs(&[
            ("A", "/h/x"), ("B", "/hy"), ("C", "d/h"), ("D", ""), ("E2", "$H"), ("F", "$"), ("G", "$-"),
        ]));
        // Earlier lines are expanded when a later one reads them, later ones not.
        assert_eq!(parsed("A=$B\nB=$H\nC=$B\n", &env), pairs(&[("A", "$H"), ("B", "/h"), ("C", "/h")]));
        assert_eq!(parsed("A=${H\nB=${x}}\nC='$H'\n", &env), pairs(&[("A", "${H"), ("B", "}"), ("C", "/h")]));
    }

    #[test]
    fn names_on_windows_ignore_ascii_case() {
        let mut map = Map::new(true);
        map.put(b"Path", b"p");
        let before = map.len();
        parse_into(b"PATH=x\nfoo=1\nFOO=2\n", &mut map);
        let added: Vec<_> = map.entries_from(before).map(|(k, v)| (k.to_vec(), v.to_vec())).collect();
        assert_eq!(added, vec![(b"foo".to_vec(), b"2".to_vec())]);
        assert_eq!(map.get(b"PATH"), Some(&b"p"[..]));
    }
}
