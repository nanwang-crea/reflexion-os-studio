//! Always release a potentially delivered press, even after an uncertain error.
use super::OpError;
pub fn paired(
    press: impl FnOnce() -> Result<(), OpError>,
    mut release: impl FnMut() -> Result<(), OpError>,
) -> Result<(), OpError> {
    let pressed = press();
    let released = release();
    if released.is_err() {
        let _ = release();
    }
    pressed.and(released)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn uncertain_press_still_releases_and_preserves_error() {
        let mut releases = 0;
        let result = paired(
            || Err(super::super::error("input_failed", "uncertain press")),
            || {
                releases += 1;
                Ok(())
            },
        );
        assert!(result.is_err());
        assert_eq!(releases, 1);
    }
    #[test]
    fn failed_release_retries_but_does_not_claim_success() {
        let mut releases = 0;
        let result = paired(
            || Ok(()),
            || {
                releases += 1;
                if releases == 1 {
                    Err(super::super::error("input_failed", "release failed"))
                } else {
                    Ok(())
                }
            },
        );
        assert!(result.is_err());
        assert_eq!(releases, 2);
    }
}
