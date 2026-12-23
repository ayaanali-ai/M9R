//! Keep the renderer visible across a channel transition without repeating the input.
pub(super) fn destination(actual: &str, expected: &str, previous: &str) -> Result<bool, String> {
    if actual == expected {
        return Ok(true);
    }
    if actual.is_empty() || actual == previous || actual == "about:blank" {
        return Ok(false);
    }
    Err("navigation mismatch: unexpected destination host or URL".into())
}
pub(super) fn read_navigation<T, G>(
    mut read: impl FnMut() -> Option<(T, String)>,
    route: Option<(&str, &str)>,
    recovered: &mut bool,
    acquire: impl FnOnce() -> Result<G, String>,
) -> Result<Option<(T, String)>, String> {
    let doc = read();
    let Some((expected, previous)) = route else {
        return Ok(doc);
    };
    let arrived = |item: &Option<(T, String)>| {
        destination(item.as_ref().map_or("", |(_, url)| url), expected, previous)
    };
    if arrived(&doc)? {
        return Ok(doc);
    }
    if *recovered {
        return Ok(None);
    }
    // Re-expose the renderer once. No keys, clicks or replay of the navigation.
    *recovered = true;
    let _guard = acquire()?;
    let fresh = read();
    Ok(if arrived(&fresh)? { fresh } else { None })
}

#[cfg(test)]
mod tests {
    use super::super::first_upload;
    use super::*;
    #[test]
    fn t1178_channel_transition_recovers_without_replaying_navigation() {
        use std::cell::Cell;
        let search = "https://www.youtube.com/results?search_query=Strawberry+Park";
        let page = "https://www.youtube.com/@strawberryparkchannel/videos";
        let grid = "Latest\nFirst regular upload\n83K\n1d ago\nMore actions";
        let focused = Cell::new(false);
        let mut recovered = false;
        let mut observe = |before: &str| {
            read_navigation(
                || {
                    if focused.get() {
                        Some((grid, page.to_owned()))
                    } else if before.is_empty() {
                        None
                    } else {
                        Some(("", before.to_owned()))
                    }
                },
                Some((page, search)),
                &mut recovered,
                || {
                    focused.set(true);
                    Ok(())
                },
            )
            .map(|doc| doc.and_then(|(text, _)| first_upload(text, Some(true))))
        };
        assert!(observe("https://www.youtube.com/@other/videos").is_err());
        assert!(!focused.get());
        assert_eq!(observe(""), Ok(Some(("First regular upload", "1d ago"))));
        focused.set(false);
        assert_eq!(observe(search), Ok(None));
        assert!(!focused.get());
        let mut reads = 0;
        assert!(read_navigation(
            || {
                reads += 1;
                (reads == 2).then(|| (grid, "https://example.org".into()))
            },
            Some((page, search)),
            &mut false,
            || Ok(())
        )
        .is_err());
    }

    #[test]
    fn navigation_readback_and_wrong_host() {
        let page = "https://www.youtube.com/@creator/videos";
        let prev = "https://www.youtube.com/results?search_query=creator";
        let entered = std::cell::Cell::new(false);
        let bad = super::super::super::super::confirm_address(
            page,
            || Some(page[1..].to_owned()),
            || {
                entered.set(true);
                Ok(())
            },
        );
        assert!(bad.is_err() && !entered.get());
        assert!(super::super::super::super::confirm_address(
            page,
            || Some(page.to_owned()),
            || Ok(())
        )
        .is_ok());
        assert_eq!(destination(prev, page, prev), Ok(false));
        assert_eq!(destination(page, page, prev), Ok(true));
        assert!(destination("https://www.google.com/search?q=ttps", page, prev).is_err());
        assert!(destination("https://www.youtube.com.fake/@creator/videos", page, prev).is_err());
    }
}
