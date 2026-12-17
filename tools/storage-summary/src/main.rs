//! Read-only storage counter for comparing the dashboard contract with Node.
use std::collections::HashSet;
use std::env;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{self, ErrorKind, Read};
use std::path::Path;
use std::process::ExitCode;

struct Summary {
    notes: usize,
    journal_projects: usize,
    checkpoints: usize,
    project_count: usize,
    note_projects: usize,
    checkpoint_projects: usize,
}

impl Summary {
    fn print(&self) {
        // Only numbers cross the process boundary.
        println!(
            concat!(
                r#"{{"totals":{{"notes":{},"journalProjects":{},"checkpoints":{}}},"#,
                r#""projectCount":{},"noteProjects":{},"checkpointProjects":{}}}"#
            ),
            self.notes,
            self.journal_projects,
            self.checkpoints,
            self.project_count,
            self.note_projects,
            self.checkpoint_projects,
        );
    }
}

fn metadata(path: &Path) -> io::Result<Option<fs::Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

// Missing stores are normal. A malformed store must not turn into a zero.
fn entries(dir: &Path) -> io::Result<impl Iterator<Item = io::Result<fs::DirEntry>>> {
    let listing = match metadata(dir)? {
        Some(meta) if meta.is_dir() => Some(fs::read_dir(dir)?),
        Some(_) => return Err(ErrorKind::InvalidData.into()),
        None => None,
    };
    Ok(listing.into_iter().flatten())
}

fn has_entry(mut input: impl Read) -> io::Result<bool> {
    // Match the existing JSONL count: any non-empty LF-delimited line counts,
    // even if the last append is incomplete. Timestamps are not needed here.
    let mut buffer = [0; 4096];
    loop {
        let len = input.read(&mut buffer)?;
        if len == 0 {
            return Ok(false);
        }
        if buffer[..len].iter().any(|&byte| byte != b'\n') {
            return Ok(true);
        }
    }
}

fn has_journal(path: &Path) -> io::Result<bool> {
    match metadata(path)? {
        Some(meta) if meta.is_file() => has_entry(File::open(path)?),
        Some(_) => Err(ErrorKind::InvalidData.into()),
        None => Ok(false),
    }
}

fn notes(project: &Path) -> io::Result<usize> {
    let mut count = 0;
    for note in entries(&project.join("notes"))? {
        let note = note?;
        if note.file_type()?.is_file() && note.file_name().to_string_lossy().ends_with(".md") {
            count += 1;
        }
    }
    Ok(count)
}

fn checkpoints(project: &Path) -> io::Result<usize> {
    let mut count = 0;
    for snapshot in entries(&project.join("snapshots"))? {
        if snapshot?.file_type()?.is_dir() {
            count += 1;
        }
    }
    Ok(count)
}

// Track the union across stores, including projects with no entries.
fn count_store(
    dir: &Path,
    slugs: &mut HashSet<OsString>,
    count: impl Fn(&Path) -> io::Result<usize>,
) -> io::Result<(usize, usize)> {
    let mut items = 0;
    let mut occupied = 0;
    for project in entries(dir)? {
        let project = project?;
        if project.file_type()?.is_dir() {
            slugs.insert(project.file_name());
            let n = count(&project.path())?;
            items += n;
            occupied += usize::from(n > 0);
        }
    }
    Ok((items, occupied))
}

fn summarize(root: &Path) -> io::Result<Summary> {
    if !fs::symlink_metadata(root)?.is_dir() {
        return Err(ErrorKind::InvalidInput.into());
    }
    let mut slugs = HashSet::new();
    let (notes, note_projects) = count_store(&root.join("vault"), &mut slugs, notes)?;
    let (journal_projects, _) = count_store(&root.join("journal"), &mut slugs, |project| {
        has_journal(&project.join("journal.jsonl")).map(usize::from)
    })?;
    let (checkpoints, checkpoint_projects) =
        count_store(&root.join("checkpoints"), &mut slugs, checkpoints)?;
    Ok(Summary {
        notes,
        journal_projects,
        checkpoints,
        project_count: slugs.len(),
        note_projects,
        checkpoint_projects,
    })
}

fn main() -> ExitCode {
    let mut args = env::args_os().skip(1);
    let (Some(root), None) = (args.next(), args.next()) else {
        eprintln!("Usage: storage-summary <storage-root>");
        return ExitCode::from(2);
    };
    match summarize(Path::new(&root)) {
        Ok(totals) => {
            totals.print();
            ExitCode::SUCCESS
        }
        Err(_) => {
            eprintln!("Storage summary unavailable");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn skips_empty_lines_across_buffers() {
        let mut input = vec![b'\n'; 9000];
        assert!(!has_entry(&input[..]).unwrap());
        input.push(b'{');
        assert!(has_entry(&input[..]).unwrap());
    }

    #[test]
    fn stops_after_first_occupied_block() {
        let mut history = Cursor::new(vec![b'x'; 100_000]);
        assert!(has_entry(&mut history).unwrap());
        assert_eq!(history.position(), 4096);
    }
}
