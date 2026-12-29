// Readalong: limit how often a transfer reports progress to the page. Every
// report is a script call the WebView holds a JNI reference for until it runs
// it. One per chunk of a 1 GB audiobook overflowed Android's table (51,200)
// and killed the app.

use std::time::{Duration, Instant};

const INTERVAL: Duration = Duration::from_millis(250);

#[derive(Default)]
pub struct Throttle {
    last: Option<Instant>,
}

impl Throttle {
    /// Whether to report now: the first time, then every `INTERVAL`, and
    /// always once everything (`total`, 0 if unknown) has been transferred.
    pub fn ready(&mut self, now: Instant, done: u64, total: u64) -> bool {
        let finished = total > 0 && done >= total;
        let due = self
            .last
            .is_none_or(|at| now.saturating_duration_since(at) >= INTERVAL);
        if finished || due {
            self.last = Some(now);
        }
        finished || due
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_large_fast_transfer_reports_a_few_times_a_second() {
        // 1 GB in 8 KB chunks over 100 seconds.
        let (total, chunk) = (1u64 << 30, 8192u64);
        let chunks = total / chunk;
        let start = Instant::now();
        let mut throttle = Throttle::default();
        let sent = (1..=chunks)
            .filter(|i| {
                let at = start + Duration::from_secs(100) * (*i as u32) / (chunks as u32);
                throttle.ready(at, i * chunk, total)
            })
            .count();
        assert!((300..=410).contains(&sent), "{sent} reports");
    }

    #[test]
    fn reports_the_first_and_the_last_chunk() {
        let now = Instant::now();
        let mut throttle = Throttle::default();
        assert!(throttle.ready(now, 1, 3));
        assert!(!throttle.ready(now, 2, 3));
        assert!(throttle.ready(now, 3, 3));
    }

    #[test]
    fn an_unknown_size_is_still_limited() {
        let now = Instant::now();
        let mut throttle = Throttle::default();
        assert!(throttle.ready(now, 1, 0));
        assert!(!throttle.ready(now, 2, 0));
    }
}
