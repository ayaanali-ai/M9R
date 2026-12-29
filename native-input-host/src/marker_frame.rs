use super::*;

// A maximized HWND includes invisible resize borders. UIA may report that
// extent, but the capture starts at the visible origin used by the broker.
pub(super) fn visible_area(
    [x, y, w, h]: [usize; 4],
    frame: RECT,
    [l, t, r, b]: Region,
) -> Result<[usize; 4], String> {
    let width = frame.right.abs_diff(frame.left) as usize;
    let height = frame.bottom.abs_diff(frame.top) as usize;
    if x + w <= width && y + h <= height {
        return Ok([x, y, w, h]);
    }
    if l > frame.left
        || t > frame.top
        || r < frame.right
        || b < frame.bottom
        || x + w > r.abs_diff(l) as usize
        || y + h > b.abs_diff(t) as usize
    {
        return Err("canvas outside capture".into());
    }
    let w = w.min(width.saturating_sub(x));
    let h = h.min(height.saturating_sub(y));
    if w < 24 || h < 24 {
        return Err("canvas outside capture".into());
    }
    Ok([x, y, w, h])
}
pub(super) fn screen_point(frame: RECT, h: Hit) -> (i32, i32) {
    (frame.left + h.x as i32, frame.top + h.y as i32)
}

#[test]
fn outer_window_request_tracks_only_visible_pixels() {
    let m = parse(&json!({"area":[0,151,1938,869],"diameter":100,"color":"#ffffff","count":31}))
        .unwrap();
    let pixels: Vec<_> = (0..1920 * 1020usize)
        .map(|i| {
            if (i % 1920).abs_diff(1700).pow(2) + (i / 1920).abs_diff(780).pow(2) < 50 * 50 {
                0xffffff
            } else {
                0
            }
        })
        .collect();
    let frame = RECT {
        left: 0,
        top: 0,
        right: 1920,
        bottom: 1020,
    };
    let outer = [-9, -9, 1929, 1029];
    let mut m = m;
    m.area = visible_area(m.area, frame, outer).unwrap();
    assert_eq!(m.area, [0, 151, 1920, 869]);
    assert_eq!(
        visible_area([50, 50, 600, 300], frame, outer).unwrap(),
        [50, 50, 600, 300]
    );
    assert!(visible_area([0, 0, 1939, 500], frame, outer).is_err());
    assert!(visible_area([1914, 0, 24, 500], frame, outer).is_err());
    let hit = locate(&m, &pixels, 1920, &mut vec![], None)
        .unwrap()
        .unwrap();
    assert!(hit.x.abs_diff(1700) <= 1 && hit.y.abs_diff(780) <= 1);
}
#[test]
fn capture_points_exclude_invisible_resize_borders() {
    let m =
        parse(&json!({"area":[0,0,320,180],"diameter":64,"color":"#ffffff","count":1})).unwrap();
    let pixels: Vec<_> = (0..320 * 180usize)
        .map(|i| {
            if (i % 320).abs_diff(120).pow(2) + (i / 320).abs_diff(90).pow(2) < 32 * 32 {
                0xffffff
            } else {
                0
            }
        })
        .collect();
    let h = locate(&m, &pixels, 320, &mut vec![], None)
        .unwrap()
        .unwrap();
    for left in [0, -1920, 1920] {
        let pt = screen_point(
            RECT {
                left,
                top: 0,
                right: left + 320,
                bottom: 180,
            },
            h,
        );
        assert!(
            pt.0.abs_diff(left + 120) <= 1 && pt.1.abs_diff(90) <= 1,
            "{pt:?}"
        );
    }
}
