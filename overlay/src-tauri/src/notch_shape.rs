use super::IslandRect;

/// Four left-hand SVG quadratics, each [start x/y, control x/y, end x/y].
pub type Edge = [[f64; 6]; 4];

impl IslandRect {
    pub fn set_edge(&mut self, edge: Option<Edge>) -> Result<(), &'static str> {
        if let Some(curves) = edge {
            for [x, y, cx, cy, ex, ey] in curves {
                if ![x, cx, ex].iter().all(|v| (0.0..=self.w / 2.0).contains(v))
                    || !(0.0 <= y && y <= ey && ey <= self.h && (cy == y || cy == ey))
                {
                    return Err("Invalid Notch curve");
                }
            }
        }
        self.edge = edge;
        Ok(())
    }

    /// The control point shares an endpoint's y, so the inverse is a square root.
    pub fn inset(&self, py: f64) -> f64 {
        let Some(edge) = &self.edge else { return 0.0 };
        let row = py - self.y;
        for &[x, y, cx, cy, ex, ey] in edge {
            if row >= y && row < ey {
                let t = if cy == y {
                    ((row - y) / (ey - y)).sqrt()
                } else {
                    1.0 - ((ey - row) / (ey - y)).sqrt()
                };
                let u = 1.0 - t;
                return u * u * x + 2.0 * u * t * cx + t * t * ex;
            }
        }
        0.0
    }
}
