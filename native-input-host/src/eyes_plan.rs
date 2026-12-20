use super::*;

pub(super) fn validate(s: &Value) -> Result<(), String> {
    let fields = s.as_object().ok_or("invalid step")?.len();
    if let Some(url) = s["navigate"].as_str() {
        if fields == 1
            && (url.starts_with("https://") || url.starts_with("http://"))
            && url.len() <= 2048
            && !url.contains(char::is_whitespace)
        {
            return Ok(());
        }
        return Err("invalid URL".into());
    }
    let selector = ["click", "type", "scroll", "waitFor", "verify"]
        .iter()
        .find_map(|k| s.get(k))
        .ok_or("missing selector")?;
    if selector["role"].as_str().is_none_or(str::is_empty) || !selector["label"].is_string() {
        return Err("exact role and label required".into());
    }
    let valid = if s.get("type").is_some() {
        fields == 2
            && s["text"]
                .as_str()
                .is_some_and(|v| !v.is_empty() && v.len() <= 16384)
    } else if s.get("scroll").is_some() {
        fields == 2
            && s["lines"]
                .as_i64()
                .is_some_and(|v| v != 0 && (-50..=50).contains(&v))
    } else {
        fields == 1
    };
    if valid {
        Ok(())
    } else {
        Err("invalid plan arguments".into())
    }
}

#[derive(Default)]
pub(super) struct Guard {
    location: Option<Value>,
    expected: Option<String>,
}

fn address(e: &Value) -> bool {
    (e["className"] == "Chrome_OmniboxView" || e["automationId"] == "urlbar-input")
        && e["actions"]["setValue"] == true
}

impl Guard {
    pub(super) fn resolve(
        &mut self,
        step: &Step,
        deadline: Instant,
        mut scan: impl FnMut() -> Result<Value, String>,
    ) -> Result<Option<Step>, String> {
        let Step::Resolve(s) = step else {
            return Ok(Some(step.clone()));
        };
        loop {
            if Instant::now() >= deadline {
                return Err("wait expired".into());
            }
            let tree = scan()?;
            let rows = tree["elements"].as_array().ok_or("UIA unavailable")?;
            let addresses: Vec<_> = rows.iter().filter(|e| address(e)).collect();
            let documents: Vec<_> = rows.iter().filter(|e| e["role"] == "document").collect();
            if addresses.len() > 1 {
                return Err("ambiguous address".into());
            }
            let bar = addresses.first().copied();
            let url = bar.and_then(|e| e["value"].as_str()).unwrap_or("");
            let location = json!([
                url,
                rows.iter()
                    .filter(|e| e["selected"] == true && e["role"] == "tab item")
                    .map(|e| &e["runtimeId"])
                    .collect::<Vec<_>>(),
                documents.first().map(|e| &e["runtimeId"])
            ]);
            if let Some(expected) = &self.expected {
                let normalized = |v: &str| {
                    v.trim_start_matches("https://")
                        .trim_end_matches('/')
                        .to_string()
                };
                let prior = self.location.as_ref().ok_or("no prior document")?;
                if prior[1] != location[1] {
                    return Err("tab changed".into());
                }
                if prior[2] == location[2] || documents.is_empty() || url.is_empty() {
                    std::thread::sleep(Duration::from_millis(30));
                    continue;
                }
                if normalized(url) != normalized(expected) {
                    return Err("unexpected destination".into());
                }
                self.expected = None;
            } else if self
                .location
                .as_ref()
                .is_some_and(|prior| *prior != location)
            {
                return Err("unexpected navigation".into());
            }
            self.location = Some(location);
            let nav = s["navigate"].as_str();
            let selector = ["click", "type", "scroll", "waitFor", "verify"]
                .iter()
                .find_map(|k| s.get(k));
            let mut matches = rows.iter().filter(|e| match selector {
                Some(q) => e["role"] == q["role"] && e["label"] == q["label"],
                None => address(e),
            });
            let found = matches.next();
            if matches.next().is_some() {
                return Err("ambiguous control".into());
            }
            if found.is_none()
                || selector.is_some_and(|q| {
                    q.get("value").is_some() && q["value"] != found.unwrap()["value"]
                })
            {
                if Instant::now() + Duration::from_millis(30) < deadline {
                    std::thread::sleep(Duration::from_millis(30));
                    continue;
                }
                return Err("control missing or value changed".into());
            }
            let e = found.unwrap();
            if e["enabled"] != true || e["valueRedacted"] == true {
                return Err("control disabled or protected".into());
            }
            if s.get("verify").is_some() || s.get("waitFor").is_some() {
                return Ok(None);
            }
            // A partial scan can still identify a unique visible match. Dispatch
            // rechecks its runtime ID at the hit point before issuing input.
            if !matches!(tree["status"].as_str(), Some("complete" | "partial")) && nav.is_none() {
                return Err("control scope unavailable".into());
            }
            let r = &e["rect"];
            let center = |a: &str, b: &str| -> Result<i32, String> {
                let v = r[a].as_i64().ok_or("missing position")?
                    + r[b].as_i64().filter(|v| *v > 0).ok_or("missing extent")? / 2;
                i16::try_from(v)
                    .map(i32::from)
                    .map_err(|_| "invalid position".into())
            };
            let (x, y) = (center("x", "width")?, center("y", "height")?);
            let key = e["runtimeId"].to_string();
            if !e["runtimeId"].as_array().is_some_and(|a| !a.is_empty()) {
                return Err("missing runtime identity".into());
            }
            if let Some(dest) = nav {
                let path = e["path"].as_array().ok_or("missing path")?;
                if documents.is_empty()
                    || documents
                        .iter()
                        .any(|d| d["path"].as_array().is_none_or(|p| path.starts_with(p)))
                {
                    return Err("untrusted address".into());
                }
                self.expected = Some(dest.into());
                return Ok(Some(Step::Navigate(x, y, key, dest.into())));
            }
            if address(e) {
                return Err("use navigate for the browser address".into());
            }
            if let Some(text) = s["text"].as_str() {
                if e["actions"]["setValue"] != true
                    || (e["value"] != "" && s["type"]["value"].is_null())
                {
                    return Err("verify editor contents first".into());
                }
                let value = e["value"].as_str().ok_or("unknown field value")?;
                return Ok(Some(Step::Type(x, y, key, text.into(), Some(value.into()))));
            }
            if let Some(n) = s["lines"].as_i64() {
                return Ok(Some(Step::Target(x, y, key, n as i32)));
            }
            return Ok(Some(Step::Target(x, y, key, 0)));
        }
    }
}
