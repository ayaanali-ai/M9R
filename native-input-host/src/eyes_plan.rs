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
    let selector = selector(s).ok_or("missing selector")?;
    if selector["role"].as_str().is_none_or(str::is_empty) || (!selector["label"].is_string()&&!selector["automationId"].is_string()) {
        return Err("exact role and label required".into());
    }
    let valid = if s.get("type").is_some()||s.get("uiaSetValue").is_some() {
        fields == 2 && s["text"].as_str().is_some_and(|v| (1..=16384).contains(&v.len()))
    } else if s.get("scroll").is_some() {
        fields == 2 && s["lines"].as_i64().is_some_and(|v| v != 0 && (-50..=50).contains(&v))
    } else {
        fields == 1
    };
    valid.then_some(()).ok_or_else(|| "invalid plan arguments".into())
}

fn selector(s: &Value) -> Option<&Value> {
    ["click", "type", "scroll", "waitFor", "verify","uiaFocus","uiaInvoke","uiaSetValue","waitForControl"].iter().find_map(|k| s.get(k))
}

fn address(e: &Value) -> bool {
    (e["className"] == "Chrome_OmniboxView" || e["automationId"] == "urlbar-input")
        && e["actions"]["setValue"] == true
}

pub(super) fn resolve(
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
        let nav = s["navigate"].as_str();
        let rows = tree["elements"].as_array().map(Vec::as_slice).unwrap_or_default();
        let selector = selector(s);
        let mut matches = rows.iter().filter(|e| match selector {
            Some(q) => e["role"] == q["role"] && ["label","automationId"].iter().all(|k|q.get(k).is_none_or(|v|e[k]==*v)),
            None => address(e),
        });
        let found = matches.next();
        let ambiguous = matches.next().is_some();
        if let Some(url) = nav {
            if found.is_none() || ambiguous {
                return Ok(Some(Step::BrowserAddress(url.into())));
            }
        } else if ambiguous {
            return Err("ambiguous control".into());
        }
        let Some(e) = found.filter(|e| selector.and_then(|q| q.get("value")).is_none_or(|v| *v == e["value"])) else {
            if (s.get("waitFor").is_some()||s.get("waitForControl").is_some()) && Instant::now() + Duration::from_millis(30) < deadline {
                std::thread::sleep(Duration::from_millis(30));
                continue;
            }
            return Err("control missing or value changed".into());
        };
        if e["enabled"] != true || e["valueRedacted"] == true {
            return Err("control disabled or protected".into());
        }
        if s.get("verify").is_some() || (s.get("waitFor").is_some()||s.get("waitForControl").is_some()) {
            if s.get("verify").is_some(){super::waypoint::verified(&e["rect"]);}
            return Ok(None);
        }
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
            let mut docs = rows.iter().filter(|d| d["role"] == "document").peekable();
            if docs.peek().is_none() || docs.any(|d| d["path"].as_array().is_none_or(|p| path.starts_with(p))) {
                return Ok(Some(Step::BrowserAddress(dest.into())));
            }
            return Ok(Some(Step::Navigate(x, y, key, dest.into())));
        }
        if address(e) {
            return Err("use navigate for the browser address".into());
        }
        if let Some(text) = s["text"].as_str() {
            if e["actions"]["setValue"] != true && !matches!(e["role"].as_str(),Some("edit"|"document"|"combobox")) {
                return Err("not an editor".into());
            }
            return Ok(Some(Step::Type(x, y, key, text.into(), selector.and_then(|q|q["value"].as_str()).map(str::to_owned))));
        }
        if let Some(n) = s["lines"].as_i64() {
            return Ok(Some(Step::Target(x, y, key, n as i32)));
        }
        return Ok(Some(Step::Target(x, y, key, 0)));
    }
}
