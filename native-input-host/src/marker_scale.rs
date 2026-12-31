use super::{locate, Hit, Marker};

#[derive(Default)]
pub(super) struct Profile {
    pub frames: usize,
    pub wait: u128,
    pub read: u128,
    pub detect: u128,
    pub input: u128,
    pub ready: u128,
}
impl Profile {
    pub(super) fn report(&self, scaled:usize, (discarded,r):(usize,&crate::eyes::capture::Readback)) -> serde_json::Value {
        serde_json::json!({"frames":self.frames,"waitUs":self.wait,"readUs":self.read,"staleFrames":discarded,
            "mapUs":r.map_us,"patchUs":r.patch_us,"ageSamples":r.age_samples,
            "ageTotalUs":r.age_total_us,"maxAgeUs":r.max_age_us,
            "detectUs":self.detect,"scaled":scaled,"inputUs":self.input,"readyUs":self.ready})
    }
    pub(super) fn arrived(&mut self, rx:&std::sync::mpsc::Receiver<()>) -> bool {
        let tick=std::time::Instant::now();
        let arrived=rx.recv_timeout(std::time::Duration::from_millis(20)).is_ok();
        self.wait+=tick.elapsed().as_micros();
        arrived
    }
}
#[derive(Default)]
pub(super) struct Track {
    // Dedicated to this capture stream and fixed field. Any pixel change
    // invalidates the whole row before detection, including the side strips.
    pub(super) blank_rows: Vec<bool>,
    pub(super) scaled: usize,
    mask: Vec<u8>,
    sample: Option<(Vec<u32>, [f32; 144])>,
    header: Vec<u32>,
}
impl Track {
    pub(super) fn find(
        &mut self,
        m: &Marker,
        p: &[u32],
        w: usize,
        first: Option<Hit>,
        last: Option<Hit>,
    ) -> Result<Option<Hit>, String> {
        if let (Some(origin), Some(prev), Some((bg, reference))) = (first, last, &self.sample) {
            if let Some((x, y, size, pattern)) = thumbnail(m, p, w, bg, &self.header,&mut self.blank_rows) {
                if size == 0 {
                    return Ok(None);
                }
                if x.abs_diff(prev.x) < 5 && y.abs_diff(prev.y) < 5 {
                    return Ok(Some(prev));
                }
                // The entire field was clear outside one marker, which has now disappeared.
                // Require a disjoint replacement and match the full silhouette at scale.
                if size < origin.size
                    && (x.abs_diff(prev.x) > origin.size || y.abs_diff(prev.y) > origin.size)
                    && pattern
                        .iter()
                        .zip(reference)
                        .map(|(a, b)| a * b)
                        .sum::<f32>()
                        >= 0.85
                {
                    self.scaled += 1;
                    return Ok(Some(Hit { x, y, ..origin }));
                }
                if size + 2 < m.diameter / 2 {
                    return Ok(None);
                }
            }
        }
        let hit = locate(m, p, w, &mut self.mask, first)?;
        if let (None, Some(h)) = (first, hit) {
            let [l, t, width, height] = m.area;
            // Use a row clear of the initial marker. A selection can include
            // static side strips as well as a toolbar above the canvas.
            let clearance = h.size / 2 + 3;
            let below = h.y + clearance;
            let y = if below < t + height {
                below
            } else {
                h.y.saturating_sub(clearance)
            };
            let bg = if y >= t && y.abs_diff(h.y) >= clearance {
                p[y * w + l..y * w + l + width].to_vec()
            } else {
                vec![p[h.y * w + l]; width]
            };
            // Ignore toolbar rows only while they match the initial frame.
            for y in t..(t + (height / 4).min(192)).min(h.y.saturating_sub(h.size / 2)) {
                let row = &p[y * w + l..y * w + l + width];
                if row == bg {
                    break;
                }
                self.header.extend_from_slice(row);
            }
            if let Some((x, y, size, pattern)) = thumbnail(m, p, w, &bg, &self.header,&mut []) {
                if x.abs_diff(h.x) <= 2 && y.abs_diff(h.y) <= 2 && size.abs_diff(h.size) <= 4 {
                    self.sample = Some((bg, pattern));
                }
            }
        }
        Ok(hit)
    }
}

// Integrate fractional pixel coverage into a normalized 12x12 image.
// Clutter, competing markers and low contrast stay on the component detector.
#[cfg(test)]
thread_local! {static ROW_CHECKS:std::cell::Cell<usize>=const {std::cell::Cell::new(0)};}
fn thumbnail(
    m: &Marker,
    p: &[u32],
    w: usize,
    blank: &[u32],
    header: &[u32],
    known_blank:&mut [bool],
) -> Option<(usize, usize, usize, [f32; 144])> {
    let [l, t, width, height] = m.area;
    if w < l + width || p.len() / w < t + height {
        return None;
    }
    let bg = blank[width / 2];
    let left = blank.iter().position(|v| *v == bg)?;
    let right = blank.iter().rposition(|v| *v == bg)? + 1;
    // Only a single flat playfield qualifies. Never mask activity in a border.
    if left.max(width - right) > width / 8 || blank[left..right].iter().any(|v| *v != bg) {
        return None;
    }
    let (mut a, mut b, mut c, mut d) = (l + width, t + height, 0, 0);
    for (y, row) in header.chunks_exact(width).enumerate() {
        if &p[(t + y) * w + l..(t + y) * w + l + width] != row {
            return None;
        }
    }
    for y in t + header.len() / width..t + height {
        if known_blank.get(y)==Some(&true) {continue;}
        let row = &p[y * w + l..y * w + l + width];
        #[cfg(test)]
        ROW_CHECKS.with(|n|n.set(n.get()+1));
        if row == blank {
            if let Some(flag)=known_blank.get_mut(y){*flag=true;}
            continue;
        }
        if row[..left] != blank[..left] || row[right..] != blank[right..] {
            return None;
        }
        let field = &row[left..right];
        if let Some(x) = field.iter().position(|v| *v != bg) {
            a = a.min(l + left + x);
            b = b.min(y);
            d = y;
            c = c.max(l + left + field.iter().rposition(|v| *v != bg)?);
            if c - a > m.diameter * 4 / 3 || d - b > m.diameter * 4 / 3 {
                return None;
            }
        }
    }
    if a > c || (c - a < 12 && d - b < 12) {
        return Some((0, 0, 0, [0.; 144]));
    }
    if a >= c || b >= d || a == l + left || b == t || c + 1 == l + right || d + 1 == t + height {
        return None;
    }
    let (dx, dy) = (c - a + 1, d - b + 1);
    if dx.abs_diff(dy) > 2 || dx.min(dy) < 12 {
        return None;
    }
    let fg = u32::from_str_radix(&m.color[1..], 16).ok()?;
    let diff =
        |v: u32| [0, 8, 16].map(|s| ((v >> s) & 255u32) as f32 - ((bg >> s) & 255u32) as f32);
    let dir = diff(fg);
    let norm = dir.iter().map(|v| v * v).sum::<f32>();
    if norm < 10000. {
        return None;
    }
    let mut mass = 0.;
    let mut sx = 0.;
    let mut sy = 0.;
    let mut moment = 0.;
    let mut samples = Vec::with_capacity(dx * dy / 4);
    let mut peak = 0f32;
    for y in 0..dy {
        for x in 0..dx {
            let v = p[(y + b) * w + a + x];
            if v == bg {
                continue;
            }
            let rgb = diff(v);
            let alpha = rgb.iter().zip(dir).map(|(a, b)| a * b).sum::<f32>() / norm;
            if alpha > 1.15
                || rgb
                    .iter()
                    .zip(dir)
                    .any(|(a, b)| (a - alpha * b).abs() > 24.)
            {
                return None;
            }
            peak = peak.max(alpha);
            let weight = alpha.max(0.);
            let (i, j) = (x as f32, y as f32);
            mass += weight;
            sx += weight * i;
            sy += weight * j;
            moment += weight * (i * i + j * j);
            samples.push((i, j, weight));
        }
    }
    if peak < 0.4 {
        return None;
    }
    // Normalize by contrast centroid and RMS radius. A single antialiased
    // edge pixel otherwise shifts the whole grid on a small growing icon.
    let (cx, cy) = (sx / mass, sy / mass);
    let radius = (moment / mass - cx * cx - cy * cy).sqrt();
    if (cx - (dx - 1) as f32 / 2.).abs() > 1.5
        || (cy - (dy - 1) as f32 / 2.).abs() > 1.5
        || radius <= 2.
    {
        return None;
    }
    let mut bins = [0f32; 144];
    for (x, y, w) in samples {
        let x = 5.5 + 4.0 * (x - cx) / radius;
        let y = 5.5 + 4.0 * (y - cy) / radius;
        for j in [y.floor(), y.floor() + 1.] {
            for i in [x.floor(), x.floor() + 1.] {
                if (0.0..12.).contains(&i) && (0.0..12.).contains(&j) {
                    bins[j as usize * 12 + i as usize] +=
                        w * (1. - (i - x).abs()) * (1. - (j - y).abs());
                }
            }
        }
    }
    let mean = bins.iter().sum::<f32>() / 144.;
    let length = bins.iter().map(|v| (v - mean).powi(2)).sum::<f32>().sqrt();
    if length <= 0. {
        return None;
    }
    Some((
        (a + c + 1) / 2,
        (b + d + 1) / 2,
        dx.max(dy),
        bins.map(|v| (v - mean) / length),
    ))
}

#[test]
fn new_antialiased_outline_on_clear_field_matches_before_full_scale() {
    let m = Marker {
        area: [0, 0, 400, 200],
        diameter: 100,
        color: "#ffffff".into(),
        count: 2,
    };
    let mut px = vec![0; 400 * 200];
    let paint = |p: &mut [u32], x: usize, r: f64, filled: bool| {
        for j in 0usize..200 {
            for i in x - 55..=x + 55 {
                let d = (i.abs_diff(x) as f64).hypot(j.abs_diff(100) as f64);
                let a = if filled {
                    r - d
                } else {
                    r * 0.04 - (r - d).abs()
                };
                p[j * 400 + i] = 0x10101 * ((a + 0.5).clamp(0., 1.) * 255.) as u32;
            }
        }
    };
    paint(&mut px, 90, 50., false);
    let mut state = Track::default();
    let first = state.find(&m, &px, 400, None, None).unwrap().unwrap();
    px.fill(0);
    paint(&mut px, 290, 10., false);
    let mut cache=Vec::new();
    let mut find = |s: &mut Track, p: &[u32]| {
        let bytes:Vec<_>=p.iter().flat_map(|v|v.to_ne_bytes()).collect();
        crate::eyes::capture::patch_tracking_rows(&mut cache,&bytes,1600,400,200,[0,0,400,200],&mut s.blank_rows);
        s.find(&m,&cache,400,Some(first),Some(first)).unwrap()
    };
    assert_eq!(find(&mut state, &px).map(|h| h.x), Some(290));
    ROW_CHECKS.with(|n|n.set(0));
    paint(&mut px,290,12.,false);
    assert_eq!(find(&mut state,&px).map(|h|h.x),Some(290));
    assert!(ROW_CHECKS.with(|n|n.get())<=30,"rechecked unchanged background rows");
    paint(&mut px, 90, 10., false);
    assert!(find(&mut state, &px).is_none());
    px.fill(0);
    paint(&mut px, 290, 10., true);
    assert!(find(&mut state, &px).is_none());

    px.fill(0);
    paint(&mut px, 90, 50., false);
    px[..400 * 12].fill(0x303030);
    let mut bordered = Track::default();
    bordered.find(&m, &px, 400, None, None).unwrap().unwrap();
    px[400 * 12..].fill(0);
    paint(&mut px, 290, 10., false);
    px[..400 * 12].fill(0x303030);
    assert_eq!(find(&mut bordered, &px).map(|h| h.x), Some(290));
    px[0] = 0xffffff;
    assert!(find(&mut bordered, &px).is_none());

    // A few extra pixels on either side of the selected surface must not
    // require waiting for full-scale animation. Any changed edge invalidates it.
    let frame = |x, r| {
        let mut p = vec![0; 400 * 200];
        paint(&mut p, x, r, false);
        for row in p.chunks_exact_mut(400) {
            row[..3].fill(0x222222);
            row[397..].fill(0x333333);
        }
        p
    };
    let mut edged = Track::default();
    let start = edged
        .find(&m, &frame(90, 50.), 400, None, None)
        .unwrap()
        .unwrap();
    let mut next = frame(290, 10.);
    let detect = |s: &mut Track, p: &[u32]| s.find(&m, p, 400, Some(start), Some(start)).unwrap();
    assert_eq!(detect(&mut edged, &next).map(|h| h.x), Some(290));
    next[400 * 100 + 399] = 0xffffff;
    assert!(detect(&mut edged, &next).is_none());
}
