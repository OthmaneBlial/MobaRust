//! Follows terminal output and hands back each line as a reader saw it, without
//! escape codes. A line is final once it leaves the screen or once the cursor
//! has moved below it and the program is quiet; see [`ScreenText::settle`].

use std::collections::VecDeque;
use std::fmt::Write as _;
use unicode_width::UnicodeWidthChar;

/// Rows kept after they left the screen, so a taller window can show them again.
const HISTORY_ROWS: usize = 500;
const MAX_ROWS: usize = 1_000;
const MAX_COLUMNS: usize = 2_000;
const MAX_CONTROL_BYTES: usize = 4_096;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Colour {
    #[default]
    Default,
    Indexed(u8),
    Rgb(u8, u8, u8),
}

const BOLD: u8 = 1;
const DIM: u8 = 2;
const ITALIC: u8 = 4;
const UNDERLINE: u8 = 8;
const INVERSE: u8 = 16;
const HIDDEN: u8 = 32;
const STRUCK: u8 = 64;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Style {
    foreground: Colour,
    background: Colour,
    flags: u8,
}

/// One column. A wide character is followed by a column holding `'\0'`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Cell {
    character: char,
    combining: String,
    style: Style,
}

impl Cell {
    fn blank(style: Style) -> Self {
        Self {
            character: ' ',
            combining: String::new(),
            style: Style {
                background: style.background,
                ..Style::default()
            },
        }
    }

    fn is_blank(&self) -> bool {
        self.character == ' ' && self.combining.is_empty() && self.style == Style::default()
    }
}

#[derive(Debug, Clone, Default)]
struct Row {
    cells: Vec<Cell>,
    /// This row carries on the line above it, which was longer than the screen.
    continues: bool,
    reported: bool,
    started_ms: u64,
}

/// One finished line. Long lines the terminal wrapped are whole again.
#[derive(Debug, Clone, Default)]
pub struct ScreenLine {
    pub started_ms: u64,
    cells: Vec<Cell>,
}

impl ScreenLine {
    pub fn text(&self) -> String {
        let mut text = String::with_capacity(self.cells.len());
        for cell in &self.cells {
            if cell.character != '\0' {
                text.push(cell.character);
                text.push_str(&cell.combining);
            }
        }
        text.truncate(text.trim_end_matches(' ').len());
        text
    }

    /// The line as HTML that uses the classes of [`html_style_sheet`].
    pub fn html(&self) -> String {
        let end = self
            .cells
            .iter()
            .rposition(|cell| !cell.is_blank())
            .map_or(0, |last| last + 1);
        let mut html = String::new();
        let mut current = Style::default();
        for cell in &self.cells[..end] {
            if cell.style != current {
                if current != Style::default() {
                    html.push_str("</span>");
                }
                current = cell.style;
                if current != Style::default() {
                    push_span(&mut html, current);
                }
            }
            for character in std::iter::once(cell.character).chain(cell.combining.chars()) {
                match character {
                    '\0' => {}
                    '&' => html.push_str("&amp;"),
                    '<' => html.push_str("&lt;"),
                    '>' => html.push_str("&gt;"),
                    other => html.push(other),
                }
            }
        }
        if current != Style::default() {
            html.push_str("</span>");
        }
        html
    }
}

fn push_span(html: &mut String, style: Style) {
    let (mut foreground, mut background) = (style.foreground, style.background);
    let mut classes = Vec::new();
    if style.flags & INVERSE != 0 {
        std::mem::swap(&mut foreground, &mut background);
        classes.push("inv".to_owned());
    }
    let mut inline = String::new();
    for (colour, class, property) in [(foreground, 'f', "color"), (background, 'b', "background")] {
        match colour {
            Colour::Default => {}
            Colour::Indexed(index) if index < 16 => classes.push(format!("{class}{index}")),
            Colour::Indexed(index) => {
                let (red, green, blue) = indexed_rgb(index);
                let _ = write!(inline, "{property}:#{red:02x}{green:02x}{blue:02x};");
            }
            Colour::Rgb(red, green, blue) => {
                let _ = write!(inline, "{property}:#{red:02x}{green:02x}{blue:02x};");
            }
        }
    }
    for (flag, class) in [
        (BOLD, "bold"),
        (DIM, "dim"),
        (ITALIC, "it"),
        (UNDERLINE, "ul"),
        (HIDDEN, "hid"),
        (STRUCK, "st"),
    ] {
        if style.flags & flag != 0 {
            classes.push(class.to_owned());
        }
    }
    html.push_str("<span");
    if !classes.is_empty() {
        let _ = write!(html, " class=\"{}\"", classes.join(" "));
    }
    if !inline.is_empty() {
        let _ = write!(html, " style=\"{inline}\"");
    }
    html.push('>');
}

/// The 6×6×6 colour cube and the grey ramp every terminal shares.
fn indexed_rgb(index: u8) -> (u8, u8, u8) {
    if index >= 232 {
        let grey = 8 + (index - 232) * 10;
        return (grey, grey, grey);
    }
    let level = |step: u8| if step == 0 { 0 } else { 55 + step * 40 };
    let index = index.saturating_sub(16);
    (level(index / 36), level(index / 6 % 6), level(index % 6))
}

pub fn html_style_sheet() -> String {
    let palette = [
        "25272a", "e5534b", "5cba6e", "e7b53c", "6a9fe8", "c77fd6", "4fbfb0", "dddbd4", "7c7f84",
        "f0756d", "7dd08d", "f2cb6a", "8db8f0", "d9a0e4", "75d3c6", "f4f2ec",
    ];
    let mut sheet = String::from(
        "body{margin:16px;background:#1d1e20;color:#dddbd4}\
         pre{font:13px/1.35 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}\
         .time{color:#95989d}.note{color:#95989d;font-style:italic}\
         .inv{background:#dddbd4;color:#1d1e20}",
    );
    for (index, colour) in palette.iter().enumerate() {
        let _ = write!(
            sheet,
            ".f{index}{{color:#{colour}}}.b{index}{{background:#{colour}}}"
        );
    }
    sheet.push_str(
        ".bold{font-weight:700}.dim{opacity:.7}.it{font-style:italic}\
         .ul{text-decoration:underline}.st{text-decoration:line-through}.hid{visibility:hidden}",
    );
    sheet
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Ground,
    Escape,
    /// Holds the last intermediate byte, for example `(` of a character set.
    EscapeIntermediate(char),
    Control,
    /// Operating system commands and other strings; their text is not shown.
    Text,
    TextEscape,
}

#[derive(Debug, Clone, Copy, Default)]
struct Cursor {
    row: usize,
    column: usize,
    style: Style,
}

#[derive(Debug)]
pub struct ScreenText {
    columns: usize,
    height: usize,
    rows: VecDeque<Row>,
    history: VecDeque<Row>,
    /// The start of a wrapped line whose end is still on the screen.
    partial: Option<ScreenLine>,
    cursor: Cursor,
    saved: Cursor,
    /// The last column is full; the next character goes to a new row.
    wrap_pending: bool,
    autowrap: bool,
    region: (usize, usize),
    full_screen_program: bool,
    line_drawing: [bool; 2],
    character_set: usize,
    last_character: char,
    state: State,
    control: String,
    lines: Vec<ScreenLine>,
}

impl ScreenText {
    pub fn new(columns: u16, rows: u16) -> Self {
        let columns = usize::from(columns).clamp(1, MAX_COLUMNS);
        let height = usize::from(rows).clamp(1, MAX_ROWS);
        Self {
            columns,
            height,
            rows: VecDeque::from([Row::default()]),
            history: VecDeque::new(),
            partial: None,
            cursor: Cursor::default(),
            saved: Cursor::default(),
            wrap_pending: false,
            autowrap: true,
            region: (0, height - 1),
            full_screen_program: false,
            line_drawing: [false; 2],
            character_set: 0,
            last_character: ' ',
            state: State::Ground,
            control: String::new(),
            lines: Vec::new(),
        }
    }

    /// Reads output that arrived at `now_ms` and returns the lines it finished.
    pub fn feed(&mut self, output: &str, now_ms: u64) -> Vec<ScreenLine> {
        for character in output.chars() {
            self.accept(character, now_ms);
        }
        std::mem::take(&mut self.lines)
    }

    /// The program has been quiet: lines above the cursor will not change now.
    pub fn settle(&mut self) -> Vec<ScreenLine> {
        // A wrapped line the cursor is still on is not finished yet.
        let mut end = self.cursor.row.min(self.rows.len());
        while end > 0 && end < self.rows.len() && self.rows[end].continues {
            end -= 1;
        }
        self.report(end);
        std::mem::take(&mut self.lines)
    }

    /// The session is over: whatever is left on the screen is final.
    pub fn finish(&mut self) -> Vec<ScreenLine> {
        self.report_screen();
        std::mem::take(&mut self.lines)
    }

    pub fn resize(&mut self, columns: u16, rows: u16) -> Vec<ScreenLine> {
        self.columns = usize::from(columns).clamp(1, MAX_COLUMNS);
        let height = usize::from(rows).clamp(1, MAX_ROWS);
        if height < self.height {
            while self.cursor.row >= height {
                self.leave_screen(0);
                self.cursor.row -= 1;
            }
            // Only blank rows can be below the cursor of a shell.
            self.rows.truncate(height);
        } else if height > self.height && self.rows.len() >= self.height {
            // A taller window shows earlier lines again above the cursor.
            for _ in self.height..height {
                let Some(row) = self.history.pop_back() else {
                    break;
                };
                self.rows.push_front(row);
                self.cursor.row += 1;
            }
        }
        self.height = height;
        self.region = (0, height - 1);
        self.cursor.column = self.cursor.column.min(self.columns - 1);
        self.wrap_pending = false;
        std::mem::take(&mut self.lines)
    }

    fn accept(&mut self, character: char, now_ms: u64) {
        match self.state {
            State::Text => match character {
                '\u{7}' | '\u{9c}' | '\u{18}' | '\u{1a}' => self.state = State::Ground,
                '\u{1b}' => self.state = State::TextEscape,
                _ => {}
            },
            // The string ended with ESC \, or was cut short by a new sequence.
            State::TextEscape if character == '\\' => self.state = State::Ground,
            _ if character == '\u{1b}' => self.state = State::Escape,
            _ if matches!(character, '\u{18}' | '\u{1a}') => self.state = State::Ground,
            // Control characters act even in the middle of a sequence.
            _ if character < ' ' => self.control_character(character, now_ms),
            State::Ground => self.print(character, now_ms),
            State::Escape | State::TextEscape => self.escape(character, now_ms),
            State::EscapeIntermediate(intermediate) => {
                if !(' '..='/').contains(&character) {
                    match intermediate {
                        '(' => self.line_drawing[0] = character == '0',
                        ')' => self.line_drawing[1] = character == '0',
                        _ => {}
                    }
                    self.state = State::Ground;
                }
            }
            State::Control => {
                if ('@'..='~').contains(&character) {
                    self.state = State::Ground;
                    let control = std::mem::take(&mut self.control);
                    self.control_sequence(&control, character, now_ms);
                } else if self.control.len() < MAX_CONTROL_BYTES {
                    self.control.push(character);
                }
            }
        }
    }

    fn control_character(&mut self, character: char, now_ms: u64) {
        match character {
            '\u{8}' => self.move_to_column(self.cursor.column.saturating_sub(1)),
            '\t' => self.move_to_column((self.cursor.column / 8 + 1) * 8),
            '\n' | '\u{b}' | '\u{c}' => self.line_feed(now_ms),
            '\r' => self.move_to_column(0),
            '\u{e}' => self.character_set = 1,
            '\u{f}' => self.character_set = 0,
            _ => {}
        }
    }

    fn escape(&mut self, character: char, now_ms: u64) {
        self.state = State::Ground;
        match character {
            '[' => {
                self.control.clear();
                self.state = State::Control;
            }
            ']' | 'P' | 'X' | '^' | '_' => self.state = State::Text,
            ' '..='/' => self.state = State::EscapeIntermediate(character),
            '7' => self.saved = self.cursor,
            '8' => self.restore_cursor(),
            'D' => self.line_feed(now_ms),
            'E' => {
                self.move_to_column(0);
                self.line_feed(now_ms);
            }
            'M' => self.reverse_line_feed(),
            'c' => {
                self.report_screen();
                let lines = std::mem::take(&mut self.lines);
                *self = Self::new(self.columns as u16, self.height as u16);
                self.lines = lines;
            }
            _ => {}
        }
    }

    fn control_sequence(&mut self, control: &str, action: char, now_ms: u64) {
        let private = control.starts_with(['?', '>', '<', '=']);
        let number = |index: usize, fallback: usize| {
            control
                .split(';')
                .nth(index)
                .and_then(|value| value.parse::<usize>().ok())
                .filter(|value| *value > 0)
                .unwrap_or(fallback)
                .min(MAX_COLUMNS)
        };
        if private {
            if control.starts_with('?') && matches!(action, 'h' | 'l') {
                for mode in control[1..].split(';') {
                    self.set_mode(mode, action == 'h');
                }
            }
            return;
        }
        if action == 'm' {
            self.set_style(control);
            return;
        }
        if self.full_screen_program || control.contains(|c: char| (' '..='/').contains(&c)) {
            return;
        }
        let count = number(0, 1);
        let row = self.cursor.row;
        let column = self.cursor.column;
        match action {
            'A' => self.move_to(row.saturating_sub(count), column),
            'B' | 'e' => self.move_to(row + count, column),
            'C' | 'a' => self.move_to(row, column + count),
            'D' => self.move_to(row, column.saturating_sub(count)),
            'E' => self.move_to(row + count, 0),
            'F' => self.move_to(row.saturating_sub(count), 0),
            'G' | '`' => self.move_to(row, count - 1),
            'H' | 'f' => self.move_to(count - 1, number(1, 1) - 1),
            'd' => self.move_to(count - 1, column),
            'I' => self.move_to_column((column / 8 + count) * 8),
            'Z' => self.move_to_column((column.div_ceil(8)).saturating_sub(count) * 8),
            'J' => self.erase_display(number(0, 0)),
            'K' => self.erase_line(number(0, 0)),
            'L' | 'M' if (self.region.0..=self.region.1).contains(&row) => {
                for _ in 0..count.min(self.region.1 + 1 - row) {
                    if action == 'L' {
                        self.insert_row(row, self.region.1);
                    } else {
                        self.remove_row(row, self.region.1);
                    }
                }
                self.move_to_column(0);
            }
            '@' => self.change_cells(|cells, columns, blank| {
                if column < cells.len() {
                    for _ in 0..count.min(columns - column) {
                        cells.insert(column, blank.clone());
                    }
                    cells.truncate(columns);
                }
            }),
            'P' => self.change_cells(|cells, _, _| {
                if column < cells.len() {
                    cells.drain(column..(column + count).min(cells.len()));
                }
            }),
            'X' => self.change_cells(|cells, columns, blank| {
                for index in column..(column + count).min(columns).min(cells.len()) {
                    cells[index] = blank.clone();
                }
            }),
            'S' => {
                for _ in 0..count.min(self.height) {
                    self.remove_row(self.region.0, self.region.1);
                }
            }
            'T' => {
                for _ in 0..count.min(self.height) {
                    self.insert_row(self.region.0, self.region.1);
                }
            }
            'b' => {
                for _ in 0..count {
                    self.print(self.last_character, now_ms);
                }
            }
            'r' => {
                let bottom = number(1, self.height).min(self.height) - 1;
                if count - 1 < bottom {
                    self.region = (count - 1, bottom);
                    self.move_to(0, 0);
                }
            }
            's' => self.saved = self.cursor,
            'u' => self.restore_cursor(),
            _ => {}
        }
    }

    fn set_mode(&mut self, mode: &str, enable: bool) {
        match mode {
            "7" => self.autowrap = enable,
            "47" | "1047" | "1049" if enable != self.full_screen_program => {
                if mode == "1049" && enable {
                    self.saved = self.cursor;
                }
                self.full_screen_program = enable;
                if mode == "1049" && !enable {
                    self.restore_cursor();
                }
            }
            _ => {}
        }
    }

    fn set_style(&mut self, control: &str) {
        let mut codes = control.split(';');
        while let Some(code) = codes.next() {
            let mut parts = code.split(':');
            let number = parts.next().unwrap_or("").parse::<u16>().unwrap_or(0);
            let style = &mut self.cursor.style;
            let set = |flags: &mut u8, flag: u8| *flags |= flag;
            match number {
                0 => *style = Style::default(),
                1 => set(&mut style.flags, BOLD),
                2 => set(&mut style.flags, DIM),
                3 => set(&mut style.flags, ITALIC),
                4 if parts.next() == Some("0") => style.flags &= !UNDERLINE,
                4 | 21 => set(&mut style.flags, UNDERLINE),
                7 => set(&mut style.flags, INVERSE),
                8 => set(&mut style.flags, HIDDEN),
                9 => set(&mut style.flags, STRUCK),
                22 => style.flags &= !(BOLD | DIM),
                23 => style.flags &= !ITALIC,
                24 => style.flags &= !UNDERLINE,
                27 => style.flags &= !INVERSE,
                28 => style.flags &= !HIDDEN,
                29 => style.flags &= !STRUCK,
                30..=37 => style.foreground = Colour::Indexed((number - 30) as u8),
                39 => style.foreground = Colour::Default,
                40..=47 => style.background = Colour::Indexed((number - 40) as u8),
                49 => style.background = Colour::Default,
                90..=97 => style.foreground = Colour::Indexed((number - 90 + 8) as u8),
                100..=107 => style.background = Colour::Indexed((number - 100 + 8) as u8),
                38 | 48 => {
                    // Both spellings exist: 38;2;r;g;b and 38:2::r:g:b.
                    let inside = parts
                        .map(|part| part.parse::<u8>().unwrap_or(0))
                        .collect::<Vec<_>>();
                    let mut next = || {
                        codes
                            .next()
                            .and_then(|value| value.parse::<u8>().ok())
                            .unwrap_or(0)
                    };
                    let colour = match inside.as_slice() {
                        [5, index, ..] => Some(Colour::Indexed(*index)),
                        [2, .., red, green, blue] => Some(Colour::Rgb(*red, *green, *blue)),
                        [] => match next() {
                            5 => Some(Colour::Indexed(next())),
                            2 => Some(Colour::Rgb(next(), next(), next())),
                            _ => None,
                        },
                        _ => None,
                    };
                    if let Some(colour) = colour {
                        if number == 38 {
                            style.foreground = colour;
                        } else {
                            style.background = colour;
                        }
                    }
                }
                _ => {}
            }
        }
    }

    fn print(&mut self, character: char, now_ms: u64) {
        if self.full_screen_program {
            return;
        }
        let character = if self.line_drawing[self.character_set] {
            line_drawing_character(character)
        } else {
            character
        };
        // Control characters of the upper range have no width.
        let Some(width) = character.width() else {
            return;
        };
        if width == 0 {
            let column = self.cursor.column;
            let pending = self.wrap_pending;
            let row = self.cursor_row();
            let mut index = if pending {
                column
            } else {
                column.saturating_sub(1)
            };
            if row
                .cells
                .get(index)
                .is_some_and(|cell| cell.character == '\0')
            {
                index = index.saturating_sub(1);
            }
            if let Some(cell) = row.cells.get_mut(index)
                && cell.combining.len() < 32
            {
                cell.combining.push(character);
            }
            return;
        }
        let width = width.min(self.columns);
        if self.wrap_pending || self.cursor.column + width > self.columns {
            if self.autowrap {
                self.cursor.column = 0;
                self.wrap_pending = false;
                self.line_feed(now_ms);
                self.cursor_row().continues = true;
            } else {
                self.cursor.column = self.columns - width;
            }
        }
        self.last_character = character;
        let column = self.cursor.column;
        let style = self.cursor.style;
        let row = self.cursor_row();
        if row.cells.is_empty() {
            row.started_ms = now_ms;
        }
        while row.cells.len() < column + width {
            row.cells.push(Cell::blank(Style::default()));
        }
        let cell = Cell {
            character,
            combining: String::new(),
            style,
        };
        // A changed line is worth writing again, a redrawn one is not.
        if row.cells[column] != cell {
            row.reported = false;
        }
        row.cells[column] = cell;
        if width == 2 {
            row.cells[column + 1] = Cell {
                character: '\0',
                combining: String::new(),
                style,
            };
        }
        let next = column + width;
        self.wrap_pending = next >= self.columns;
        self.cursor.column = next.min(self.columns - 1);
    }

    fn cursor_row(&mut self) -> &mut Row {
        while self.rows.len() <= self.cursor.row {
            self.rows.push_back(Row::default());
        }
        &mut self.rows[self.cursor.row]
    }

    fn move_to(&mut self, row: usize, column: usize) {
        self.cursor.row = row.min(self.height - 1);
        self.move_to_column(column);
    }

    fn move_to_column(&mut self, column: usize) {
        self.cursor.column = column.min(self.columns - 1);
        self.wrap_pending = false;
    }

    fn restore_cursor(&mut self) {
        self.cursor = self.saved;
        self.move_to(self.cursor.row, self.cursor.column);
    }

    fn line_feed(&mut self, now_ms: u64) {
        if self.full_screen_program {
            return;
        }
        let row = self.cursor_row();
        if row.cells.is_empty() {
            row.started_ms = now_ms;
        }
        self.wrap_pending = false;
        if self.cursor.row == self.region.1 {
            self.remove_row(self.region.0, self.region.1);
        } else if self.cursor.row + 1 < self.height {
            self.cursor.row += 1;
        }
        self.cursor_row();
    }

    fn reverse_line_feed(&mut self) {
        if self.full_screen_program {
            return;
        }
        if self.cursor.row == self.region.0 {
            self.insert_row(self.region.0, self.region.1);
        } else {
            self.cursor.row = self.cursor.row.saturating_sub(1);
        }
    }

    /// Takes `top` away and leaves a blank row at `bottom`.
    fn remove_row(&mut self, top: usize, bottom: usize) {
        if top < self.rows.len() {
            self.leave_screen(top);
            if bottom < self.rows.len() + 1 {
                self.rows.insert(bottom, Row::default());
            }
        }
    }

    fn insert_row(&mut self, top: usize, bottom: usize) {
        if top < self.rows.len() {
            if bottom < self.rows.len() {
                self.leave_screen(bottom);
            }
            self.rows.insert(top, Row::default());
        }
    }

    fn leave_screen(&mut self, index: usize) {
        let continued = self.rows.get(index + 1).is_some_and(|row| row.continues);
        let Some(mut row) = self.rows.remove(index) else {
            return;
        };
        if index == 0 {
            self.report_row(&mut row, continued);
            if self.history.len() == HISTORY_ROWS {
                self.history.pop_front();
            }
            self.history.push_back(row);
        } else {
            self.report_row(&mut row, false);
        }
    }

    fn report_row(&mut self, row: &mut Row, continued: bool) {
        if row.reported {
            return;
        }
        row.reported = true;
        let mut line = match self.partial.take() {
            Some(line) if row.continues => line,
            Some(line) => {
                self.lines.push(line);
                ScreenLine::default()
            }
            None => ScreenLine::default(),
        };
        if line.cells.is_empty() {
            line.started_ms = row.started_ms;
        }
        line.cells.extend(row.cells.iter().cloned());
        if continued {
            self.partial = Some(line);
        } else {
            self.lines.push(line);
        }
    }

    /// Reports the rows before `end`.
    fn report(&mut self, end: usize) {
        for index in 0..end {
            let continued = index + 1 < end && self.rows[index + 1].continues;
            let mut row = std::mem::take(&mut self.rows[index]);
            self.report_row(&mut row, continued);
            self.rows[index] = row;
        }
    }

    fn report_screen(&mut self) {
        let end = self
            .rows
            .iter()
            .rposition(|row| row.cells.iter().any(|cell| !cell.is_blank()))
            .map_or(0, |last| last + 1);
        self.report(end);
        self.lines.extend(self.partial.take());
    }

    fn erase_display(&mut self, mode: usize) {
        let home = self.cursor.row == 0 && self.cursor.column == 0;
        match mode {
            2 => self.clear_screen(),
            0 if home => self.clear_screen(),
            0 => {
                self.erase_line(0);
                self.rows.truncate(self.cursor.row + 1);
            }
            1 => {
                for row in self.rows.iter_mut().take(self.cursor.row) {
                    *row = Row::default();
                }
                self.erase_line(1);
            }
            _ => {}
        }
    }

    fn clear_screen(&mut self) {
        self.report_screen();
        self.rows.clear();
        self.cursor_row();
    }

    fn erase_line(&mut self, mode: usize) {
        let column = self.cursor.column;
        self.change_cells(|cells, _, blank| {
            let range = match mode {
                0 => column..cells.len().max(column),
                1 => 0..(column + 1).min(cells.len()),
                2 => 0..cells.len(),
                _ => return,
            };
            if range.end == cells.len() && blank.is_blank() {
                cells.truncate(range.start);
            } else {
                for index in range {
                    cells[index] = blank.clone();
                }
            }
        });
    }

    /// Edits the cursor's row and notes whether that changed what it shows.
    fn change_cells(&mut self, edit: impl FnOnce(&mut Vec<Cell>, usize, &Cell)) {
        let columns = self.columns;
        let blank = Cell::blank(self.cursor.style);
        let row = self.cursor_row();
        let before = row.reported.then(|| row.cells.clone());
        edit(&mut row.cells, columns, &blank);
        if before.is_some_and(|before| before != row.cells) {
            row.reported = false;
        }
    }
}

/// The DEC character set that older programs draw boxes with.
fn line_drawing_character(character: char) -> char {
    match character {
        'j' => '┘',
        'k' => '┐',
        'l' => '┌',
        'm' => '└',
        'n' => '┼',
        'q' => '─',
        't' => '├',
        'u' => '┤',
        'v' => '┴',
        'w' => '┬',
        'x' => '│',
        'a' => '▒',
        '`' => '◆',
        '~' => '·',
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn texts(lines: Vec<ScreenLine>) -> Vec<String> {
        lines.iter().map(ScreenLine::text).collect()
    }

    /// Everything a session of `output` puts in its log.
    fn log(columns: u16, rows: u16, output: &str) -> Vec<String> {
        let mut screen = ScreenText::new(columns, rows);
        let mut lines = texts(screen.feed(output, 0));
        lines.extend(texts(screen.finish()));
        lines
    }

    #[test]
    fn colours_and_cursor_moves_leave_only_what_was_shown() {
        assert_eq!(
            log(80, 24, "\x1b[1;31mfailed\x1b[0m: disk\r\nnext\r\n"),
            ["failed: disk", "next"]
        );
        // A progress counter, a backspace and an erased suggestion.
        assert_eq!(log(80, 24, "10%\r50%\r100%\r\n"), ["100%"]);
        assert_eq!(log(80, 24, "lsx\x08 \x08\r\n"), ["ls"]);
        assert_eq!(log(80, 24, "$ git status\x1b[7D\x1b[K\r\n"), ["$ git"]);
        assert_eq!(
            log(80, 24, "\x1b]0;title\x07a\x1b]8;;http://x\x1b\\b\r\n"),
            ["ab"]
        );
        assert_eq!(log(80, 24, "\x1b(0lqk\x1b(B\r\n"), ["┌─┐"]);
    }

    #[test]
    fn every_line_is_kept_once_when_output_scrolls() {
        let output = (0..500)
            .map(|line| format!("{line}\r\n"))
            .collect::<String>();
        let expected = (0..500).map(|line| line.to_string()).collect::<Vec<_>>();
        assert_eq!(log(80, 5, &output), expected);

        // Quiet moments in between change neither the order nor the count.
        let mut screen = ScreenText::new(80, 5);
        let mut lines = Vec::new();
        for line in 0..500 {
            lines.extend(screen.feed(&format!("{line}\r\n"), 0));
            if line % 3 == 0 {
                lines.extend(screen.settle());
            }
        }
        lines.extend(screen.finish());
        assert_eq!(texts(lines), expected);
    }

    #[test]
    fn a_line_longer_than_the_screen_is_one_line() {
        let long = "x".repeat(25);
        assert_eq!(log(10, 5, &format!("{long}\r\nend\r\n")), [&long, "end"]);
        let output = format!("{long}\r\n").repeat(10);
        assert_eq!(log(10, 4, &output), vec![long; 10]);
        // Exactly full rows do not add an empty line.
        assert_eq!(log(5, 5, "abcde\r\nf\r\n"), ["abcde", "f"]);
    }

    #[test]
    fn a_waiting_prompt_is_not_final_but_earlier_lines_are() {
        let mut screen = ScreenText::new(80, 24);
        assert!(screen.feed("done\r\n$ rm", 7).is_empty());
        let settled = screen.settle();
        assert_eq!(settled[0].started_ms, 7);
        assert_eq!(texts(settled), ["done"]);
        assert!(screen.settle().is_empty());
        screen.feed(" -i file\r\nremove file? ", 9);
        assert_eq!(texts(screen.settle()), ["$ rm -i file"]);
        assert_eq!(texts(screen.finish()), ["remove file?"]);
    }

    #[test]
    fn clearing_the_screen_keeps_what_was_on_it() {
        assert_eq!(
            log(80, 24, "one\r\ntwo\r\n\x1b[H\x1b[2J\x1b[3Jthree\r\n"),
            ["one", "two", "three"]
        );
        assert_eq!(log(80, 24, "one\r\n\x1b[H\x1b[Jtwo\r\n"), ["one", "two"]);
        assert_eq!(log(80, 24, "one\r\n\x1bctwo\r\n"), ["one", "two"]);
    }

    #[test]
    fn full_screen_programs_are_left_out() {
        assert_eq!(
            log(
                80,
                24,
                "$ vim\r\n\x1b[?1049h\x1b[2J\x1b[Hfile text\r\n~\x1b[?1049l$ exit\r\n"
            ),
            ["$ vim", "$ exit"]
        );
    }

    #[test]
    fn a_prompt_redrawn_above_a_settled_line_is_logged_again() {
        let mut screen = ScreenText::new(80, 24);
        screen.feed("~/work\r\n> ", 0);
        assert_eq!(texts(screen.settle()), ["~/work"]);
        // The shell replaces its two-line prompt when the command starts.
        screen.feed("\x1b[1A\r\x1b[J> make\r\nok\r\n", 0);
        assert_eq!(texts(screen.settle()), ["> make", "ok"]);
        // Drawing the same text again adds nothing.
        screen.feed("\x1b[2A\r> make\r\nok\r\n", 0);
        assert!(texts(screen.settle()).is_empty());
    }

    #[test]
    fn window_size_changes_neither_lose_nor_repeat_lines() {
        let mut screen = ScreenText::new(80, 10);
        let mut lines = screen.feed("1\r\n2\r\n3\r\n4\r\n5\r\n6\r\n", 0);
        lines.extend(screen.resize(80, 3));
        lines.extend(screen.feed("7\r\n8\r\n", 0));
        lines.extend(screen.resize(40, 12));
        lines.extend(screen.feed("9\r\n", 0));
        lines.extend(screen.finish());
        assert_eq!(texts(lines), ["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    }

    #[test]
    fn a_status_row_below_a_scroll_region_stays_out_of_the_way() {
        let output = "\x1b[1;3r\x1b[4;1Hbusy\x1b[1;1Ha\r\nb\r\nc\r\nd\r\n\x1b[r";
        let lines = log(80, 4, output);
        assert_eq!(&lines[..2], ["a", "b"]);
        assert_eq!(lines.iter().filter(|line| *line == "busy").count(), 1);
    }

    #[test]
    fn wide_and_combining_characters_keep_their_columns() {
        assert_eq!(log(80, 24, "日本\x1b[5Gx\r\n"), ["日本x"]);
        assert_eq!(log(80, 24, "e\u{301}t\u{e9}\r\n"), ["e\u{301}t\u{e9}"]);
        assert_eq!(log(3, 24, "a日本\r\n"), ["a日本"]);
    }

    #[test]
    fn html_escapes_text_and_keeps_colours() {
        let mut screen = ScreenText::new(80, 24);
        screen.feed(
            "<b>&\x1b[1;31mred\x1b[38;5;196mx\x1b[38;2;1;2;3my\x1b[0;7mz\x1b[0m\r\n",
            0,
        );
        let html = screen.settle()[0].html();
        assert_eq!(
            html,
            "&lt;b&gt;&amp;<span class=\"f1 bold\">red</span>\
             <span class=\"bold\" style=\"color:#ff0000;\">x</span>\
             <span class=\"bold\" style=\"color:#010203;\">y</span><span class=\"inv\">z</span>"
        );
        assert!(html_style_sheet().contains(".f1{color:#e5534b}"));
    }

    proptest! {
        #[test]
        fn any_output_is_read_without_a_panic(
            output in "[\\x00-\\x7f\u{9b}日é\u{301}]{0,400}",
            columns in 1_u16..40,
            rows in 1_u16..12,
            split in 0_usize..400,
        ) {
            let mut screen = ScreenText::new(columns, rows);
            let middle = output.char_indices().nth(split).map_or(output.len(), |(index, _)| index);
            screen.feed(&output[..middle], 1);
            screen.settle();
            screen.resize(rows * 3, columns / 2 + 1);
            screen.feed(&output[middle..], 2);
            screen.finish();
        }

        #[test]
        fn sequences_of_controls_are_read_without_a_panic(
            parts in proptest::collection::vec((0_u16..30, 0_u16..30, "[A-Za-z@`]", "[a-z]{0,12}"), 0..80),
        ) {
            let mut screen = ScreenText::new(17, 6);
            for (first, second, action, text) in parts {
                screen.feed(&format!("\x1b[{first};{second}{action}{text}\n"), 0);
                screen.feed(&format!("\x1b[?{first}{action}\x1bM{text}"), 0);
            }
            screen.finish();
        }
    }
}
