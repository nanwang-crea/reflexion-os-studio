use super::*;
use std::time::{Duration, Instant};
pub fn pause(milliseconds: u64, cancel: &AtomicBool) -> Result<(), OpError> {
    let deadline = Instant::now() + Duration::from_millis(milliseconds);
    loop {
        check_cancel(cancel)?;
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Ok(());
        }
        std::thread::sleep(remaining.min(Duration::from_millis(10)));
    }
}
pub fn drag_points(x: u32, y: u32, to_x: u32, to_y: u32) -> impl Iterator<Item = (u32, u32)> {
    (1..=20).map(move |step| {
        let coordinate = |start: u32, end: u32| {
            (i64::from(start) + (i64::from(end) - i64::from(start)) * step / 20) as u32
        };
        (coordinate(x, to_x), coordinate(y, to_y))
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn drag_includes_exact_endpoint_in_both_directions() {
        let points: Vec<_> = drag_points(100, 0, 0, 100).collect();
        assert_eq!(points.len(), 20);
        assert_eq!(points.last(), Some(&(0, 100)));
        assert!(points.iter().all(|(x, y)| *x <= 100 && *y <= 100));
    }
    #[test]
    fn pause_honors_existing_cancellation() {
        assert!(pause(2000, &AtomicBool::new(true)).is_err());
    }
}
