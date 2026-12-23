//! Finds the parts of terminal output that get a color, and what the user
//! searches for. The interface only draws the color: the text, copies and logs
//! stay as the program sent them.
//!
//! Patterns run here because this engine takes linear time, so a rule a user
//! writes can be slow but can never freeze the window.

use mobarust_core::{HighlightSet, HighlightSettings};
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use tauri::State;

const MAX_RULES: usize = 100;
const MAX_LINES: usize = 500;
const MAX_LINE_BYTES: usize = 20_000;
const MAX_SPANS_PER_LINE: usize = 100;
const MAX_PATTERN_BYTES: usize = 1 << 20;
const COLORS: [&str; 7] = ["red", "yellow", "green", "cyan", "blue", "magenta", "gray"];

/// A search keeps the newest matches. The interface knows the same number.
const MAX_MATCHES: usize = 100_000;

/// Start and end in UTF-16 units, as the interface counts, and a color.
type Span = (usize, usize, String);

/// The number of the line, then start and end in UTF-16 units.
type Match = (usize, usize, usize);

struct Rule {
    /// `None` claims a part so that later rules leave it alone.
    color: Option<String>,
    pattern: Regex,
    accept: fn(&str, usize, usize) -> bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct RuleProblem {
    /// Counted from 1, as in the editor.
    line: usize,
    message: String,
}

type RuleCache = HashMap<(HighlightSet, String), Arc<Vec<Rule>>>;

#[derive(Default)]
pub struct Highlighter(Mutex<RuleCache>);

impl Highlighter {
    fn rules(&self, set: HighlightSet, text: String) -> Arc<Vec<Rule>> {
        let mut cache = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if cache.len() > 8 {
            cache.clear();
        }
        Arc::clone(cache.entry((set, text)).or_insert_with_key(|(set, text)| {
            let mut rules = user_rules(text).0;
            rules.extend(built_in(*set));
            Arc::new(rules)
        }))
    }
}

#[tauri::command]
pub async fn highlight_lines(
    highlighter: State<'_, Highlighter>,
    set: HighlightSet,
    rules: String,
    lines: Vec<String>,
) -> Result<Vec<Vec<Span>>, String> {
    if rules.len() > HighlightSettings::MAX_RULES_BYTES || lines.len() > MAX_LINES {
        return Err("too much text to highlight".into());
    }
    let rules = highlighter.rules(set, rules);
    Ok(lines.iter().map(|line| spans(&rules, line)).collect())
}

/// Finds an expression the user typed in the search bar of a terminal.
#[tauri::command]
pub async fn find_in_lines(
    pattern: String,
    case_sensitive: bool,
    lines: Vec<String>,
) -> Result<VecDeque<Match>, String> {
    let pattern = RegexBuilder::new(&pattern)
        .case_insensitive(!case_sensitive)
        .size_limit(MAX_PATTERN_BYTES)
        .build()
        .map_err(problem)?;
    let mut matches = VecDeque::new();
    for (index, line) in lines.iter().enumerate() {
        let (mut byte, mut unit) = (0, 0);
        for found in pattern.find_iter(line).filter(|found| !found.is_empty()) {
            unit += line[byte..found.start()].encode_utf16().count();
            let start = unit;
            unit += found.as_str().encode_utf16().count();
            byte = found.end();
            if matches.len() == MAX_MATCHES {
                matches.pop_front();
            }
            matches.push_back((index, start, unit));
        }
    }
    Ok(matches)
}

#[tauri::command]
pub async fn highlight_check(rules: String) -> Vec<RuleProblem> {
    if rules.len() > HighlightSettings::MAX_RULES_BYTES {
        return vec![RuleProblem {
            line: 1,
            message: "all rules together are too long".into(),
        }];
    }
    user_rules(&rules).1
}

fn user_rules(text: &str) -> (Vec<Rule>, Vec<RuleProblem>) {
    let (mut rules, mut problems) = (Vec::new(), Vec::new());
    for (index, line) in text.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() || line == "#" || line.starts_with("# ") {
            continue;
        }
        let rule = if rules.len() < MAX_RULES {
            user_rule(line)
        } else {
            Err(format!("only {MAX_RULES} rules can be used"))
        };
        match rule {
            Ok(rule) => rules.push(rule),
            Err(message) => problems.push(RuleProblem {
                line: index + 1,
                message,
            }),
        }
    }
    (rules, problems)
}

fn user_rule(line: &str) -> Result<Rule, String> {
    let (color, pattern) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
    let color = color.to_ascii_lowercase();
    let is_hex = color.strip_prefix('#').is_some_and(|digits| {
        digits.len() == 6 && digits.bytes().all(|digit| digit.is_ascii_hexdigit())
    });
    if !is_hex && !COLORS.contains(&color.as_str()) {
        return Err(format!(
            "\"{color}\" is not a color. Use {} or #rrggbb",
            COLORS.join(", ")
        ));
    }
    if pattern.trim().is_empty() {
        return Err("add a regular expression after the color".into());
    }
    let pattern = RegexBuilder::new(pattern.trim())
        .case_insensitive(true)
        .size_limit(MAX_PATTERN_BYTES)
        .build()
        .map_err(problem)?;
    Ok(Rule {
        color: Some(color),
        pattern,
        accept: |_, _, _| true,
    })
}

/// What is wrong with an expression the user wrote, in a few words.
fn problem(error: regex::Error) -> String {
    if let regex::Error::CompiledTooBig(_) = error {
        return "this expression is too large".into();
    }
    // The engine draws the place over several lines; the reason comes last.
    let text = error.to_string();
    let reason = text.rsplit("error: ").next().unwrap_or(&text);
    reason.trim().to_owned()
}

fn spans(rules: &[Rule], line: &str) -> Vec<Span> {
    if line.len() > MAX_LINE_BYTES {
        return Vec::new();
    }
    let mut taken: Vec<(usize, usize, Option<&str>)> = Vec::new();
    for rule in rules {
        for found in rule.pattern.find_iter(line) {
            let (start, end) = (found.start(), found.end());
            if taken.len() >= MAX_SPANS_PER_LINE {
                break;
            }
            // The first rule that takes a part keeps it.
            let free = taken.iter().all(|taken| end <= taken.0 || taken.1 <= start);
            if start < end && free && (rule.accept)(line, start, end) {
                taken.push((start, end, rule.color.as_deref()));
            }
        }
    }
    taken.sort_unstable();
    let units = |byte: usize| {
        if line.is_ascii() {
            byte
        } else {
            line[..byte].encode_utf16().count()
        }
    };
    taken
        .into_iter()
        .filter_map(|(start, end, color)| Some((units(start), units(end), color?.to_owned())))
        .collect()
}

/// A word on its own: not a piece of a path, an option, a file name or an address.
fn is_word(line: &str, start: usize, end: usize) -> bool {
    let before = line[..start].chars().next_back();
    let mut after = line[end..].chars();
    let next = after.next();
    let joins = |c: char| c.is_alphanumeric() || "_-/\\@".contains(c);
    before.is_none_or(|c| !joins(c) && !".$".contains(c))
        && next.is_none_or(|c| !joins(c))
        && !(next == Some('.') && after.next().is_some_and(char::is_alphanumeric))
}

fn is_ipv4(line: &str, start: usize, end: usize) -> bool {
    let address = line[start..end].split(['/', ':']).next().unwrap_or("");
    let before = line[..start].chars().next_back();
    let mut after = line[end..].chars();
    let next = after.next();
    address.parse::<Ipv4Addr>().is_ok()
        && before.is_none_or(|c| !c.is_alphanumeric() && c != '.')
        && !(next == Some('.') && after.next().is_some_and(|c| c.is_ascii_digit()))
}

fn is_ipv6(line: &str, start: usize, end: usize) -> bool {
    let address = line[start..end].split('/').next().unwrap_or("");
    let outside = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric() && c != ':');
    address.len() > 2
        && address.parse::<Ipv6Addr>().is_ok()
        && outside(line[..start].chars().next_back())
        && outside(line[end..].chars().next())
}

type BuiltIn = (&'static str, &'static str, fn(&str, usize, usize) -> bool);

const NEUTRAL: &str = "";

/// Read before `GENERIC`, so "0 errors" and "up to date" stay plain.
const PLAIN: &[BuiltIn] = &[
    (
        NEUTRAL,
        r"\b(?:no|zero|without(?: any)?|0)(?: [\w-]+){0,2} (?:errors?|warnings?|failures?|failed|alerts?|problems?|crc|drop(?:s|ped)?|invalid|rejected|denied)\b",
        is_word,
    ),
    (
        NEUTRAL,
        r"\b(?:up to|(?:set|look|clean|back|start|pick|speed|keep)(?:s|ed|ing|ting)? up|(?:scroll|slow|page|count|drill)(?:s|ed|ing)? down)\b",
        is_word,
    ),
];

const GENERIC: &[BuiltIn] = &[
    (
        "red",
        r"\bnot (?:ok|found|connected|ready|running|available|responding|allowed|permitted)\b",
        is_word,
    ),
    (
        "red",
        r"\b(?:errors?|err|fail|fails|failed|failures?|fatal|critical|crit|alert|emergency|emerg|panic|denied|refused|rejected|unreachable|invalid|abort(?:ed|ing)?|exceptions?|segfault|corrupt(?:ed|ion)?|killed|dead|down|offline)\b",
        is_word,
    ),
    (
        "yellow",
        r"\b(?:warn|warnings?|deprecated|timed? ?out|timeouts?|retry|retrying|skipped|missing|unknown|unstable|degraded|pending|stopping|stopped|restarting|disabled|inactive|disconnected|expired|shutting down)\b",
        is_word,
    ),
    (
        "green",
        r"\b(?:ok|okay|success(?:ful(?:ly)?)?|succeeded|passed|active|enabled|running|started|connected|established|accepted|up|online|ready|done|completed?|healthy|alive)\b",
        is_word,
    ),
    ("blue", r"(?-i:\b(?:INFO|NOTICE)\b)", is_word),
    ("gray", r"(?-i:\b(?:DEBUG|TRACE)\b)", is_word),
    (
        "cyan",
        r"\b\d{1,3}(?:\.\d{1,3}){3}(?:/\d{1,2}|:\d{1,5})?\b",
        is_ipv4,
    ),
    (
        "cyan",
        r"[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}(?:/\d{1,3})?",
        is_ipv6,
    ),
];

const LINUX: &[BuiltIn] = &[
    (
        "gray",
        r"^(?:(?-i:[A-Z][a-z]{2}) [ \d]\d \d{2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:z|[+-]\d{2}:?\d{2})?)",
        |_, _, _| true,
    ),
    ("blue", r"[\w./@-]+\[\d+\]:", |_, _, _| true),
    (
        "red",
        r"\b(?:authentication failure|invalid user|failed password|connection (?:refused|reset|timed out)|out of memory|oom-kill(?:er)?|i/o error|read-only file ?system|no space left on device|permission denied|operation not permitted|core dumped|call trace|blocked for more than \d+ seconds)\b",
        is_word,
    ),
    (
        "yellow",
        r"\b(?:session closed|connection closed|reloading|suppressed|throttled|rate.?limit(?:ed|ing)?)\b",
        is_word,
    ),
    (
        "green",
        r"\b(?:accepted (?:password|publickey|keyboard-interactive(?:/pam)?)|session opened|reached target|mounted|finished)\b",
        is_word,
    ),
];

const NETWORK: &[BuiltIn] = &[
    // Vendor messages carry their severity: %FACILITY-3-NAME.
    (
        "red",
        r"%[a-z][a-z0-9_]*(?:-[a-z][a-z0-9_]*)*-[0-3]-[a-z0-9_]+",
        |_, _, _| true,
    ),
    (
        "yellow",
        r"%[a-z][a-z0-9_]*(?:-[a-z][a-z0-9_]*)*-4-[a-z0-9_]+",
        |_, _, _| true,
    ),
    (
        "blue",
        r"%[a-z][a-z0-9_]*(?:-[a-z][a-z0-9_]*)*-[5-7]-[a-z0-9_]+",
        |_, _, _| true,
    ),
    (
        "red",
        r"\b(?:administratively down|admin down|(?:up|down)/down|down/up|line protocol is down|err-?disabled?|not ?connect(?:ed)?|suspended|half-duplex|a-half|(?:duplex|vlan) mismatch|bpdu ?guard|shutdown)\b",
        |_, _, _| true,
    ),
    (
        "green",
        r"\b(?:up/up|line protocol is up|full/(?:dr|bdr|drother)|full-duplex|a-full|a-1000|forwarding|fwd|trunking)\b",
        |_, _, _| true,
    ),
    (
        "yellow",
        r"\b(?:blocking|blk|learning|lrn|listening|lis|standby|exstart|exchange|loading|2way|opensent|openconfirm|idle|monitoring|flapping)\b",
        is_word,
    ),
    (
        "blue",
        r"\b(?:gi|gigabitethernet|te|tengigabitethernet|tengige|fa|fastethernet|twe|twentyfivegige|fo|fortygigabitethernet|hu|hundredgige|eth|ethernet|po|port-channel|vlan|lo|loopback|tu|tunnel|se|serial|mgmt|ge-|xe-|et-|ae|irb\.|wan|lan|dmz)\d+(?:[/:.]\d+)*\b",
        |_, _, _| true,
    ),
    (
        "magenta",
        r"\b(?:[0-9a-f]{2}(?::[0-9a-f]{2}){5}|[0-9a-f]{2}(?:-[0-9a-f]{2}){5}|[0-9a-f]{4}(?:\.[0-9a-f]{4}){2}|[0-9a-f]{6}-[0-9a-f]{6})\b",
        |_, _, _| true,
    ),
];

fn built_in(set: HighlightSet) -> Vec<Rule> {
    let (specific, generic) = match set {
        HighlightSet::Off | HighlightSet::Custom => return Vec::new(),
        HighlightSet::Generic => (&[][..], GENERIC),
        HighlightSet::Linux => (LINUX, GENERIC),
        HighlightSet::Network => (NETWORK, GENERIC),
    };
    static COMPILED: LazyLock<Mutex<HashMap<&'static str, Regex>>> = LazyLock::new(Mutex::default);
    let mut compiled = COMPILED.lock().unwrap_or_else(PoisonError::into_inner);
    [PLAIN, specific, generic]
        .into_iter()
        .flatten()
        .map(|&(color, pattern, accept)| Rule {
            color: (color != NEUTRAL).then(|| color.to_owned()),
            pattern: compiled
                .entry(pattern)
                .or_insert_with(|| {
                    RegexBuilder::new(pattern)
                        .case_insensitive(true)
                        .build()
                        .expect("a built-in pattern is valid")
                })
                .clone(),
            accept,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    /// `line` with every colored part written as `[color:text]`.
    fn colored(set: HighlightSet, rules: &str, line: &str) -> String {
        let highlighter = Highlighter::default();
        let units: Vec<u16> = line.encode_utf16().collect();
        let (mut text, mut at) = (String::new(), 0);
        let slice = |start: usize, end: usize| String::from_utf16(&units[start..end]).unwrap();
        for (start, end, color) in spans(&highlighter.rules(set, rules.into()), line) {
            text += &slice(at, start);
            text += &format!("[{color}:{}]", slice(start, end));
            at = end;
        }
        text + &slice(at, units.len())
    }

    #[test]
    fn generic_words_get_a_color_unless_they_mean_something_else() {
        let check = |line: &str, expected: &str| {
            assert_eq!(colored(HighlightSet::Generic, "", line), expected);
        };
        check("ERROR: disk", "[red:ERROR]: disk");
        check("[ OK ] Started", "[ [green:OK] ] [green:Started]");
        check("service not running.", "service [red:not running].");
        // Counts of zero, names and options are not news.
        check(
            "12 passed, 0 failed, no errors",
            "12 [green:passed], 0 failed, no errors",
        );
        check("0 input errors, 0 CRC", "0 input errors, 0 CRC");
        check(
            "/var/log/error.log error-prone --enabled up-to-date",
            "/var/log/error.log error-prone --enabled up-to-date",
        );
        check("packages are up to date", "packages are up to date");
        check("terror okapi updown", "terror okapi updown");
    }

    #[test]
    fn addresses_are_recognised_and_times_are_not() {
        let line = |text: &str| colored(HighlightSet::Generic, "", text);
        let v4 = [192, 0, 2, 10].map(|part| part.to_string()).join(".");
        assert_eq!(
            line(&format!("from {v4}:22 to")),
            format!("from [cyan:{v4}:22] to")
        );
        assert_eq!(line(&format!("net {v4}/24")), format!("net [cyan:{v4}/24]"));
        assert_eq!(
            line(&format!("v{v4} {v4}.7 300.1.1.1")),
            format!("v{v4} {v4}.7 300.1.1.1")
        );
        assert_eq!(
            line("at 12:34:56, std::string, :: go"),
            "at 12:34:56, std::string, :: go"
        );
        assert_eq!(
            line("on fe80::1 and ::1/128"),
            "on [cyan:fe80::1] and [cyan:::1/128]"
        );
    }

    #[test]
    fn linux_and_network_sets_know_their_own_words() {
        assert_eq!(
            colored(
                HighlightSet::Linux,
                "",
                "Dec  3 10:00:01 web sshd[99]: Failed password for root"
            ),
            "[gray:Dec  3 10:00:01] web [blue:sshd[99]:] [red:Failed password] for root"
        );
        assert_eq!(
            colored(
                HighlightSet::Network,
                "",
                "Gi1/0/1 is administratively down, line protocol is down"
            ),
            "[blue:Gi1/0/1] is [red:administratively down], [red:line protocol is down]"
        );
        assert_eq!(
            colored(
                HighlightSet::Network,
                "",
                "%LINK-3-UPDOWN: Vlan10 00aa.11bb.22cc up/up"
            ),
            "[red:%LINK-3-UPDOWN]: [blue:Vlan10] [magenta:00aa.11bb.22cc] [green:up/up]"
        );
        assert_eq!(colored(HighlightSet::Off, "", "error"), "error");
    }

    #[test]
    fn user_rules_win_and_positions_count_like_the_interface() {
        let rules = "# my notes\nblue error\n\n#ff8800 JIRA-\\d+";
        assert_eq!(
            colored(HighlightSet::Generic, rules, "é😀 error jira-12 warning"),
            "é😀 [blue:error] [#ff8800:jira-12] [yellow:warning]"
        );
        assert_eq!(
            colored(HighlightSet::Custom, rules, "error warning"),
            "[blue:error] warning"
        );
    }

    #[test]
    fn a_wrong_rule_is_reported_with_its_line_and_the_others_still_work() {
        let (rules, problems) = user_rules("red ok\npurple x\nred\ngreen (\n#12345 x\nblue b");
        assert_eq!(rules.len(), 2);
        let lines: Vec<_> = problems.iter().map(|problem| problem.line).collect();
        assert_eq!(lines, [2, 3, 4, 5]);
        assert_eq!(problems[2].message, "unclosed group");
        assert!(problems[0].message.contains("purple"));
    }

    #[test]
    fn a_costly_rule_cannot_hang_the_application() {
        let rules = user_rules("red (a+)+$\nred (x+x+)+y").0;
        let line = "a".repeat(10_000) + "!" + &"x".repeat(5_000);
        let started = Instant::now();
        spans(&rules, &line);
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(
            user_rules("red (a{1000}){1000}").1[0]
                .message
                .contains("too large")
        );
    }

    #[test]
    fn a_search_finds_each_match_once() {
        let find = |pattern: &str, case_sensitive, lines: &[&str]| {
            let lines = lines.iter().map(|line| line.to_string()).collect();
            tauri::async_runtime::block_on(find_in_lines(pattern.into(), case_sensitive, lines))
        };
        assert_eq!(
            find(r"\d+", false, &["2026-12-23", "", "é😀 7"]).unwrap(),
            [(0, 0, 4), (0, 5, 7), (0, 8, 10), (2, 4, 5)]
        );
        // The start and end of a line, and no empty matches.
        assert_eq!(
            find(r"^\w|ok$|x*", false, &["one ok", "two"]).unwrap(),
            [(0, 0, 1), (0, 4, 6), (1, 0, 1)]
        );
        assert_eq!(find("OK", true, &["ok OK"]).unwrap(), [(0, 3, 5)]);
        assert_eq!(find("(", false, &[]).unwrap_err(), "unclosed group");
        let started = Instant::now();
        find("(a+)+$", false, &[&("a".repeat(100_000) + "!")]).unwrap();
        assert!(started.elapsed() < Duration::from_secs(2));
        let newest = find(".", false, &["b", &"a".repeat(MAX_MATCHES)]).unwrap();
        assert_eq!((newest.len(), newest[0]), (MAX_MATCHES, (1, 0, 1)));
    }
}
