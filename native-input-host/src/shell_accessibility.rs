//! Exact Windows shell control inspection and invocation. Never synthesizes mouse input.
use serde_json::{json, Value};
use windows::core::Interface;
use windows::Win32::{
    Foundation::{HWND, POINT},
    System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    },
    UI::Accessibility::{
        CUIAutomation8, IUIAutomation, IUIAutomation2, IUIAutomationCacheRequest,
        IUIAutomationElement, IUIAutomationElement6, IUIAutomationExpandCollapsePattern, IUIAutomationInvokePattern, IUIAutomationLegacyIAccessiblePattern,
        IUIAutomationScrollPattern, IUIAutomationSelectionItemPattern, IUIAutomationTogglePattern,
        IUIAutomationTreeWalker, IUIAutomationValuePattern, UIA_AutomationIdPropertyId,
        UIA_BoundingRectanglePropertyId, UIA_ButtonControlTypeId, UIA_CheckBoxControlTypeId,
        UIA_ClassNamePropertyId, UIA_ComboBoxControlTypeId, UIA_ControlTypePropertyId,
        UIA_EditControlTypeId, UIA_HasKeyboardFocusPropertyId, UIA_HyperlinkControlTypeId,
        UIA_InvokePatternId, UIA_IsControlElementPropertyId, UIA_IsEnabledPropertyId,
        UIA_IsOffscreenPropertyId, UIA_IsPasswordPropertyId, UIA_LabeledByPropertyId, UIA_HelpTextPropertyId,
        UIA_ExpandCollapsePatternId, UIA_FullDescriptionPropertyId, UIA_LegacyIAccessibleDefaultActionPropertyId,
        UIA_LegacyIAccessiblePatternId, UIA_ListControlTypeId, UIA_ListItemControlTypeId,
        UIA_LocalizedControlTypePropertyId, UIA_MenuItemControlTypeId, UIA_NamePropertyId,
        UIA_RadioButtonControlTypeId, UIA_ScrollHorizontalScrollPercentPropertyId,
        UIA_ScrollHorizontalViewSizePropertyId, UIA_ScrollHorizontallyScrollablePropertyId,
        UIA_ScrollPatternId, UIA_ScrollVerticalScrollPercentPropertyId,
        UIA_ScrollVerticalViewSizePropertyId, UIA_ScrollVerticallyScrollablePropertyId,
        UIA_SelectionItemPatternId, UIA_SelectionItemIsSelectedPropertyId, UIA_TabItemControlTypeId, UIA_TogglePatternId, UIA_ToggleToggleStatePropertyId,
        UIA_TreeItemControlTypeId, UIA_ValueIsReadOnlyPropertyId, UIA_ValuePatternId,
    },
    UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    },
};

const MAX_DESKTOP_STRUCTURE_ELEMENTS: usize = 4096;
const MAX_DESKTOP_STRUCTURE_DEPTH: usize = 64;

thread_local! {
    static STAGE_CLIENT: std::cell::RefCell<Option<IUIAutomation>> = const { std::cell::RefCell::new(None) };
}

// Only the serial stage worker retains a client. No elements, trees or target identities survive a read.
// Release the interface on this thread before uninitializing COM, never inside a Windows TLS destructor.
pub fn stage_automation_session() -> Option<impl Drop> {
    struct Session(ComApartment, std::marker::PhantomData<*mut ()>);
    impl Drop for Session {
        fn drop(&mut self) { STAGE_CLIENT.take(); }
    }
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().ok()?;
    let apartment = ComApartment;
    let client = new_non_focusing_automation().ok()?;
    STAGE_CLIENT.set(Some(client));
    Some(Session(apartment, std::marker::PhantomData))
}

pub(crate) fn create_non_focusing_automation() -> windows::core::Result<IUIAutomation> {
    match STAGE_CLIENT.with_borrow(Clone::clone) {
        Some(client) => Ok(client),
        None => new_non_focusing_automation(),
    }
}

/// Create one UI Automation client with implicit target focusing disabled.
/// Explicitly foregrounded input remains in its separate dispatch path; this
/// setting only prevents UIA patterns from activating a background target as
/// a side effect before invoking the requested semantic action.
fn new_non_focusing_automation() -> windows::core::Result<IUIAutomation> {
    let automation: IUIAutomation =
        unsafe { CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) }?;
    let automation2: IUIAutomation2 = automation.cast()?;
    unsafe {
        automation2.SetAutoSetFocus(false)?;
    }
    Ok(automation)
}

/// Read only UIA state patterns that can prove an activation changed the
/// control's state. The state is sampled on the same live element immediately
/// before and after dispatch; a fresh window observation remains a separate
/// required part of the caller's action review.
fn activation_state(element: &IUIAutomationElement) -> Value {
    use windows::Win32::UI::Accessibility::{
        IUIAutomationSelectionItemPattern, IUIAutomationTogglePattern,
        UIA_SelectionItemPatternId, UIA_TogglePatternId,
    };
    let toggle = unsafe { element.GetCurrentPattern(UIA_TogglePatternId) }
        .and_then(|pattern| pattern.cast::<IUIAutomationTogglePattern>())
        .ok()
        .and_then(|pattern| unsafe { pattern.CurrentToggleState() }.ok())
        .map(|state| state.0);
    let selected = unsafe { element.GetCurrentPattern(UIA_SelectionItemPatternId) }
        .and_then(|pattern| pattern.cast::<IUIAutomationSelectionItemPattern>())
        .ok()
        .and_then(|pattern| unsafe { pattern.CurrentIsSelected() }.ok())
        .map(|state| state.as_bool());
    let expanded = unsafe { element.GetCurrentPattern(UIA_ExpandCollapsePatternId) }
        .and_then(|pattern| pattern.cast::<IUIAutomationExpandCollapsePattern>())
        .ok()
        .and_then(|pattern| unsafe { pattern.CurrentExpandCollapseState() }.ok())
        .map(|state| state.0);
    json!({ "toggleState": toggle, "selected": selected, "expandCollapseState": expanded })
}

/// Select the state property relevant to the dispatch path and report whether
/// the control reached the expected state. Ordinary controls without one of
/// these usable state properties continue through the caller's existing
/// observed/no-contradiction path.
fn activation_state_verification(mechanism: &str, before: &Value, after: &Value) -> Option<Value> {
    let toggle_before = before.get("toggleState").and_then(Value::as_i64);
    let toggle_after = after.get("toggleState").and_then(Value::as_i64);
    let selected_before = before.get("selected").and_then(Value::as_bool);
    let selected_after = after.get("selected").and_then(Value::as_bool);
    let expand_before = before.get("expandCollapseState").and_then(Value::as_i64);
    let expand_after = after.get("expandCollapseState").and_then(Value::as_i64);

    let (pattern, before_state, after_state, matches_expected) = match mechanism {
        "toggle-pattern" => ("toggle", before.get("toggleState")?.clone(), after.get("toggleState")?.clone(),
            toggle_before.zip(toggle_after).is_some_and(|(old, new)| old != new)),
        "selection-pattern" => ("selection", before.get("selected")?.clone(), after.get("selected")?.clone(),
            selected_after == Some(true)),
        "expand-collapse-pattern" => {
            let old = expand_before?;
            // UIA LeafNode controls do not have an expandable state transition.
            if old == 3 { return None; }
            let expected = expand_after.is_some_and(|new| if old == 0 { new == 1 || new == 2 } else { new == 0 });
            ("expand-collapse", before.get("expandCollapseState")?.clone(), after.get("expandCollapseState").cloned().unwrap_or(Value::Null), expected)
        }
        _ if expand_before.is_some() => {
            let old = expand_before?;
            if old == 3 { return None; }
            let expected = expand_after.is_some_and(|new| if old == 0 { new == 1 || new == 2 } else { new == 0 });
            ("expand-collapse", before.get("expandCollapseState")?.clone(), after.get("expandCollapseState").cloned().unwrap_or(Value::Null), expected)
        }
        _ if toggle_before.is_some() => ("toggle", before.get("toggleState")?.clone(), after.get("toggleState").cloned().unwrap_or(Value::Null),
            toggle_before.zip(toggle_after).is_some_and(|(old, new)| old != new)),
        _ if selected_before.is_some() => ("selection", before.get("selected")?.clone(), after.get("selected").cloned().unwrap_or(Value::Null),
            selected_after == Some(true)),
        _ => return None,
    };
    Some(json!({ "pattern": pattern, "status": if matches_expected { "verified" } else { "mismatch" },
        "before": before_state, "after": after_state }))
}

/// Full-tree walks (`desktop_structure`/`window_structure`) previously read
/// each element's properties one at a time through `Current*` getters, each a
/// separate cross-process COM call to the target application -- roughly ten
/// round trips per element, so a 4096-element window could cost ~45,000 of
/// them. `IUIAutomationCacheRequest` lets UI Automation fetch every property
/// (and pattern) listed here, for one element, in a single round trip; the
/// walker then reads them back locally via the matching `Cached*` getters
/// with no further cross-process calls. The dispatch-only identity check uses
/// a deliberately smaller request because it needs only one selected tab's
/// identity, role, and selected state.
fn build_structure_cache_request(
    automation: &IUIAutomation,
    identity_only: bool,
) -> windows::core::Result<IUIAutomationCacheRequest> {
    use windows::Win32::UI::Accessibility::UIA_TextPatternId;
    let request = unsafe { automation.CreateCacheRequest() }?;
    let identity_properties = [
        UIA_IsControlElementPropertyId,
        UIA_IsOffscreenPropertyId,
        UIA_BoundingRectanglePropertyId,
        UIA_NamePropertyId,
        UIA_ControlTypePropertyId,
        UIA_LocalizedControlTypePropertyId,
        UIA_ClassNamePropertyId,
        UIA_AutomationIdPropertyId,
        UIA_IsEnabledPropertyId,
        UIA_HasKeyboardFocusPropertyId,
        UIA_SelectionItemIsSelectedPropertyId,
        UIA_ToggleToggleStatePropertyId,
    ];
    let full_properties = [
        UIA_IsControlElementPropertyId,
        UIA_IsOffscreenPropertyId,
        UIA_BoundingRectanglePropertyId,
        UIA_NamePropertyId,
        UIA_HelpTextPropertyId,
        UIA_FullDescriptionPropertyId,
        UIA_LabeledByPropertyId,
        UIA_ControlTypePropertyId,
        UIA_LocalizedControlTypePropertyId,
        UIA_ClassNamePropertyId,
        UIA_AutomationIdPropertyId,
        UIA_IsEnabledPropertyId,
        UIA_HasKeyboardFocusPropertyId,
        UIA_SelectionItemIsSelectedPropertyId,
        UIA_ToggleToggleStatePropertyId,
        UIA_IsPasswordPropertyId,
        UIA_ValueIsReadOnlyPropertyId,
        UIA_LegacyIAccessibleDefaultActionPropertyId,
        UIA_ScrollHorizontallyScrollablePropertyId,
        UIA_ScrollVerticallyScrollablePropertyId,
        UIA_ScrollHorizontalScrollPercentPropertyId,
        UIA_ScrollVerticalScrollPercentPropertyId,
        UIA_ScrollHorizontalViewSizePropertyId,
        UIA_ScrollVerticalViewSizePropertyId,
    ];
    let properties = if identity_only {
        identity_properties.as_slice()
    } else {
        full_properties.as_slice()
    };
    for &property in properties {
        unsafe { request.AddProperty(property) }?;
    }
    // Requesting these patterns here (not just their properties above) is what
    // lets GetCachedPatternAs below avoid its own separate round trip just to
    // check whether an element supports the pattern at all.
    let identity_patterns = [UIA_SelectionItemPatternId, UIA_TogglePatternId];
    let full_patterns = [
        UIA_InvokePatternId,
        UIA_SelectionItemPatternId,
        UIA_TogglePatternId,
        UIA_LegacyIAccessiblePatternId,
        UIA_ValuePatternId,
        UIA_TextPatternId,
        UIA_ScrollPatternId,
    ];
    let patterns = if identity_only {
        identity_patterns.as_slice()
    } else {
        full_patterns.as_slice()
    };
    for &pattern in patterns {
        unsafe { request.AddPattern(pattern) }?;
    }
    Ok(request)
}

struct ComApartment;

impl Drop for ComApartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

/// UIA's live runtime identity is shared across observers and does not depend on
/// a snapshot's generated ref or the control's current tree position.
pub(crate) fn element_runtime_id(element: &IUIAutomationElement) -> Option<Vec<i32>> {
    use windows::Win32::System::Com::SAFEARRAY;
    use windows::Win32::System::Ole::{SafeArrayAccessData, SafeArrayDestroy, SafeArrayGetDim,
        SafeArrayGetElemsize, SafeArrayGetLBound, SafeArrayGetUBound, SafeArrayUnaccessData};
    struct OwnedArray(*mut SAFEARRAY);
    impl Drop for OwnedArray {
        fn drop(&mut self) { unsafe { let _ = SafeArrayDestroy(self.0); } }
    }
    let array = unsafe { element.GetRuntimeId() }.ok()?;
    if array.is_null() { return None; }
    let owned = OwnedArray(array);
    if unsafe { SafeArrayGetDim(owned.0) } != 1 || unsafe { SafeArrayGetElemsize(owned.0) } != 4 { return None; }
    let lower = unsafe { SafeArrayGetLBound(owned.0, 1) }.ok()?;
    let upper = unsafe { SafeArrayGetUBound(owned.0, 1) }.ok()?;
    let length = upper.checked_sub(lower)?.checked_add(1)?;
    if !(1..=128).contains(&length) { return None; }
    let mut data = core::ptr::null_mut();
    unsafe { SafeArrayAccessData(owned.0, &mut data) }.ok()?;
    let result = if data.is_null() { None } else {
        Some(unsafe { core::slice::from_raw_parts(data.cast::<i32>(), length as usize) }.to_vec())
    };
    unsafe { let _ = SafeArrayUnaccessData(owned.0); }
    result
}

#[path = "caret.rs"]
pub(crate) mod caret;

fn editor_caret_point(element: &IUIAutomationElement) -> Option<Value> {
    use windows::Win32::UI::Accessibility::{IUIAutomationTextPattern2, UIA_TextPattern2Id};
    let pattern = unsafe { element.GetCurrentPattern(UIA_TextPattern2Id) }.ok()?.cast::<IUIAutomationTextPattern2>().ok()?;
    let mut active = windows::core::BOOL::default();
    let range = unsafe { pattern.GetCaretRange(&mut active) }.ok()?;
    text_range_point(element, &range)
}

fn appended_text_point(element: &IUIAutomationElement, suffix: &str) -> Option<Value> {
    use windows::Win32::UI::Accessibility::{IUIAutomationTextPattern, UIA_TextPatternId, TextPatternRangeEndpoint_End};
    let pattern = unsafe { element.GetCurrentPattern(UIA_TextPatternId) }.ok()?.cast::<IUIAutomationTextPattern>().ok()?;
    let document = unsafe { pattern.DocumentRange() }.ok()?;
    let range = unsafe { document.FindText(&windows::core::BSTR::from(suffix), true, false) }.ok()?;
    if unsafe { range.CompareEndpoints(TextPatternRangeEndpoint_End, &document, TextPatternRangeEndpoint_End) }.ok()? != 0 {
        return None;
    }
    text_range_point(element, &range)
}

fn text_range_point(element: &IUIAutomationElement, range: &windows::Win32::UI::Accessibility::IUIAutomationTextRange) -> Option<Value> {
    range_edge(element, range, false)
}

fn range_edge(element: &IUIAutomationElement, range: &windows::Win32::UI::Accessibility::IUIAutomationTextRange, right: bool) -> Option<Value> {
    use windows::Win32::System::Ole::{SafeArrayDestroy, SafeArrayGetDim, SafeArrayGetElement,
        SafeArrayGetElemsize, SafeArrayGetLBound, SafeArrayGetUBound};
    let array = unsafe { range.GetBoundingRectangles() }.ok()?;
    if array.is_null() { return None; }
    let read = || -> Option<Value> {
        if unsafe { SafeArrayGetDim(array) } != 1 || unsafe { SafeArrayGetElemsize(array) } != 8 {
            return None;
        }
        let lower = unsafe { SafeArrayGetLBound(array, 1) }.ok()?;
        let upper = unsafe { SafeArrayGetUBound(array, 1) }.ok()?;
        let count = upper.checked_sub(lower)?.checked_add(1)?;
        if count <= 0 || count % 4 != 0 { return None; }
        let bounds = unsafe { element.CurrentBoundingRectangle() }.ok()?;
        for line in 0..(count / 4).min(32) {
            let mut rect = [0.0f64; 4];
            for (offset, coordinate) in rect.iter_mut().enumerate() {
                let index = lower.checked_add(line * 4 + offset as i32)?;
                unsafe { SafeArrayGetElement(array, &index, (coordinate as *mut f64).cast()) }.ok()?;
            }
            let [x, y, width, height] = rect;
            let center_y = y + height / 2.0;
            if rect.iter().all(|n| n.is_finite()) && width >= 0.0 && height > 0.0
                && x >= bounds.left as f64 && x < bounds.right as f64
                && y >= bounds.top as f64 && y + height <= bounds.bottom as f64 {
                return Some(json!({ "x": caret::range_x(x, width, right), "y": center_y }));
            }
        }
        None
    };
    let point = read();
    unsafe { let _ = SafeArrayDestroy(array); }
    point
}

fn unix_nanos() -> String {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default().as_nanos().to_string()
}

#[cfg(feature = "test-fixtures")]
fn fixture_dispatch_barrier(value: &Value) -> Result<(), crate::InputDispatchError> {
    if value.get("fixtureDispatchBarrier").and_then(Value::as_bool) != Some(true) { return Ok(()); }
    let requested = std::env::var_os("M9R_NATIVE_TEST_BARRIER_DIR").ok_or_else(|| crate::InputDispatchError::not_dispatched("fixture barrier directory missing"))?;
    let directory = std::fs::canonicalize(requested).map_err(|e| crate::InputDispatchError::not_dispatched(e.to_string()))?;
    let temporary = std::fs::canonicalize(std::env::temp_dir()).map_err(|e| crate::InputDispatchError::not_dispatched(e.to_string()))?;
    if !directory.starts_with(&temporary) || !directory.file_name().is_some_and(|name| name.to_string_lossy().starts_with("m9r-native-stream-barrier-")) {
        return Err(crate::InputDispatchError::not_dispatched("fixture barrier must be a disposable test directory"));
    }
    let released = directory.join("released");
    if released.exists() { return Ok(()); }
    let ready = directory.join(format!("ready-{}", std::process::id()));
    match std::fs::OpenOptions::new().write(true).create_new(true).open(ready) {
        Ok(_) => (), Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(crate::InputDispatchError::not_dispatched(error.to_string())),
    }
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let count = std::fs::read_dir(&directory).map_err(|e| crate::InputDispatchError::not_dispatched(e.to_string()))?
            .filter_map(Result::ok).filter(|entry| entry.file_name().to_string_lossy().starts_with("ready-")).count();
        if count >= 2 || released.exists() {
            let _ = std::fs::OpenOptions::new().write(true).create_new(true).open(&released);
            return Ok(());
        }
        if std::time::Instant::now() >= deadline { return Err(crate::InputDispatchError::not_dispatched("fixture dispatch barrier did not receive two independent native helpers")); }
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
}

pub fn control_at_point(value: &Value, invoke: bool) -> Result<Value, crate::InputDispatchError> {
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
        .ok()
        .map_err(|e| e.to_string())?;
    let _apartment = ComApartment;
    let coordinate = |key| {
        value
            .get(key)
            .and_then(Value::as_i64)
            .filter(|n| (-32768..=32767).contains(n))
            .map(|n| n as i32)
            .ok_or_else(|| format!("invalid {key} coordinate"))
    };
    let point = POINT {
        x: coordinate("x")?,
        y: coordinate("y")?,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetWindowThreadProcessId, WindowFromPoint, GA_ROOT,
    };
    let root = unsafe { GetAncestor(WindowFromPoint(point), GA_ROOT) };
    if root.0.is_null() {
        return Err("The exact input window disappeared".into());
    }
    let mut root_pid = 0;
    unsafe { GetWindowThreadProcessId(root, Some(&mut root_pid)) };
    let automation = create_non_focusing_automation().map_err(|error| {
        crate::InputDispatchError::not_dispatched(format!(
            "UI Automation could not disable implicit target focus; no control action was sent: {error}"
        ))
    })?;
    let hit = hit_test::underlying(&automation,point,root)?;
    // Decorative glyphs often have a named button as their
    // parent). Walk up a few ancestors for one that is named, enabled, and
    // whose bounds still contain the point, rather than failing the whole
    // activation because the exact leaf happened to be unnamed.
    let walker: IUIAutomationTreeWalker =
        unsafe { automation.ControlViewWalker() }.map_err(|e| e.to_string())?;
    let mut element = hit;
    for _ in 0..4 {
        let label = unsafe { element.CurrentName() }
            .ok()
            .map(|v| v.to_string())
            .unwrap_or_default();
        let enabled = unsafe { element.CurrentIsEnabled() }
            .ok()
            .map(|v| v.as_bool())
            .unwrap_or(false);
        let pid = unsafe { element.CurrentProcessId() }.unwrap_or(0);
        let rect = unsafe { element.CurrentBoundingRectangle() }.ok();
        let contains = rect.is_some_and(|r| {
            point.x >= r.left && point.y >= r.top && point.x < r.right && point.y < r.bottom
        });
        if pid > 0 && enabled && contains && !label.trim().is_empty() {
            break;
        }
        let Ok(parent) = (unsafe { walker.GetParentElement(&element) }) else {
            break;
        };
        element = parent;
    }
    let label = unsafe { element.CurrentName() }
        .map_err(|e| e.to_string())?
        .to_string();
    let class = unsafe { element.CurrentClassName() }
        .map_err(|e| e.to_string())?
        .to_string();
    let pid = unsafe { element.CurrentProcessId() }.map_err(|e| e.to_string())?;
    let rect = unsafe { element.CurrentBoundingRectangle() }.map_err(|e| e.to_string())?;
    let enabled = unsafe { element.CurrentIsEnabled() }
        .map_err(|e| e.to_string())?
        .as_bool();
    if pid <= 0
        || !enabled
        || label.trim().is_empty()
        || point.x < rect.left
        || point.y < rect.top
        || point.x >= rect.right
        || point.y >= rect.bottom
    {
        return Err("No named enabled accessibility control at the exact point".into());
    }
    let mut confirmed = false;
    let mut dispatch_accepted = false;
    let mut mechanism: Option<&str> = None;
    let mut state_verification = None;
    if invoke {
        // Reinspection binds invocation to the previously inspected label and PID;
        // a changing taskbar cannot silently redirect the authorized action.
        if value.get("label").and_then(Value::as_str) != Some(&label)
            || value.get("pid").and_then(Value::as_i64) != Some(pid as i64)
            || value
                .get("windowId")
                .and_then(Value::as_str)
                .and_then(|s| s.parse::<u64>().ok())
                != Some(root.0 as u64)
            || value.get("windowPid").and_then(Value::as_u64) != Some(root_pid as u64)
        {
            return Err(
                "The accessibility control changed before invocation; no input was sent".into(),
            );
        }
        let state_before = activation_state(&element);
        if let Ok(pattern) = unsafe { element.GetCurrentPattern(UIA_InvokePatternId) }
            .and_then(|p| p.cast::<IUIAutomationInvokePattern>())
        {
            unsafe { pattern.Invoke() }
                .map_err(|e| crate::InputDispatchError::uncertain(e.to_string()))?;
            dispatch_accepted = true;
            mechanism = Some("invoke-pattern");
        } else if let Ok(pattern) = unsafe { element.GetCurrentPattern(UIA_TogglePatternId) }
            .and_then(|p| p.cast::<IUIAutomationTogglePattern>())
        {
            unsafe { pattern.Toggle() }
                .map_err(|e| crate::InputDispatchError::uncertain(e.to_string()))?;
            dispatch_accepted = true;
            mechanism = Some("toggle-pattern");
        } else if let Ok(pattern) = unsafe { element.GetCurrentPattern(UIA_SelectionItemPatternId) }
            .and_then(|p| p.cast::<IUIAutomationSelectionItemPattern>())
        {
            unsafe { pattern.Select() }
                .map_err(|e| crate::InputDispatchError::uncertain(e.to_string()))?;
            dispatch_accepted = true;
            mechanism = Some("selection-pattern");
        } else if let Ok(pattern) = unsafe { element.GetCurrentPattern(UIA_ExpandCollapsePatternId) }
            .and_then(|p| p.cast::<IUIAutomationExpandCollapsePattern>())
        {
            use windows::Win32::UI::Accessibility::{ExpandCollapseState_Collapsed, ExpandCollapseState_Expanded,
                ExpandCollapseState_LeafNode, ExpandCollapseState_PartiallyExpanded};
            let state = unsafe { pattern.CurrentExpandCollapseState() }
                .map_err(|e| crate::InputDispatchError::not_dispatched(e.to_string()))?;
            let dispatch = if state == ExpandCollapseState_Collapsed {
                unsafe { pattern.Expand() }
            } else if state == ExpandCollapseState_Expanded || state == ExpandCollapseState_PartiallyExpanded {
                unsafe { pattern.Collapse() }
            } else if state == ExpandCollapseState_LeafNode {
                return Err(crate::InputDispatchError::not_dispatched("The UI Automation control is a leaf and has no expandable state"));
            } else {
                return Err(crate::InputDispatchError::not_dispatched("The UI Automation control has an unknown expand/collapse state"));
            };
            dispatch.map_err(|e| crate::InputDispatchError::uncertain(e.to_string()))?;
            dispatch_accepted = true;
            mechanism = Some("expand-collapse-pattern");
        } else {
            // Windows taskbar buttons expose the older accessibility default
            // action rather than InvokePattern. Both are semantic operations;
            // neither requires cursor warping or simulated foreground input.
            let pattern: IUIAutomationLegacyIAccessiblePattern =
                unsafe { element.GetCurrentPattern(UIA_LegacyIAccessiblePatternId) }
                    .and_then(|p| p.cast())
                    .map_err(|e| {
                        format!("Control has no independent accessibility activation: {e}")
                    })?;
            unsafe { pattern.DoDefaultAction() }
                .map_err(|e| crate::InputDispatchError::uncertain(e.to_string()))?;
            dispatch_accepted = true;
            mechanism = Some("legacy-default-action");
        }
        let state_after = activation_state(&element);
        if let Some(mechanism) = mechanism {
            state_verification = activation_state_verification(mechanism, &state_before, &state_after);
            confirmed = state_verification.as_ref().and_then(|evidence| evidence.get("status"))
                .and_then(Value::as_str) == Some("verified");
        }
    }
    let supports_invoke = unsafe { element.GetCurrentPattern(UIA_InvokePatternId) }
        .and_then(|p| p.cast::<IUIAutomationInvokePattern>())
        .is_ok();
    let supports_select = unsafe { element.GetCurrentPattern(UIA_SelectionItemPatternId) }
        .and_then(|p| p.cast::<IUIAutomationSelectionItemPattern>())
        .is_ok();
    let supports_toggle = unsafe { element.GetCurrentPattern(UIA_TogglePatternId) }
        .and_then(|p| p.cast::<IUIAutomationTogglePattern>())
        .is_ok();
    let legacy = unsafe { element.GetCurrentPattern(UIA_LegacyIAccessiblePatternId) }
        .and_then(|p| p.cast::<IUIAutomationLegacyIAccessiblePattern>());
    let default_action = legacy
        .as_ref()
        .ok()
        .and_then(|p| unsafe { p.CurrentDefaultAction() }.ok())
        .map(|name| name.to_string());
    let focused = unsafe { element.CurrentHasKeyboardFocus() }
        .map_err(|e| {
            if dispatch_accepted {
                crate::InputDispatchError::uncertain(e.to_string())
            } else {
                crate::InputDispatchError::not_dispatched(e.to_string())
            }
        })?
        .as_bool();
    Ok(
        json!({"label":label,"class":class,"pid":pid,"windowId":(root.0 as u64).to_string(),"windowPid":root_pid,"supportsInvoke":supports_invoke,"supportsSelect":supports_select,"supportsToggle":supports_toggle,"defaultAction":default_action,"mechanism":mechanism,"stateVerification":state_verification,"focused":focused,"rect":{"x":rect.left,"y":rect.top,"width":rect.right-rect.left,"height":rect.bottom-rect.top},"invoked":invoke,"confirmed":confirmed}),
    )
}

/// Captures a bounded control-view UI Automation tree rooted at the Windows desktop.
///
/// This is deliberately a semantic snapshot only. Private process IDs, HWNDs, and
/// provider-specific COM handles stay inside the native boundary; the TypeScript
/// stage maps these screen-space rectangles into the exact desktop capture used by
/// the provider. An incomplete tree is still useful, so depth/element limits and
/// individual UIA read failures degrade to `partial` instead of making the whole
/// desktop observation unavailable.
pub fn desktop_structure(value: &Value) -> Result<Value, String> {
    let max_elements = value
        .get("maxElements")
        .and_then(Value::as_u64)
        .unwrap_or(MAX_DESKTOP_STRUCTURE_ELEMENTS as u64)
        .clamp(1, MAX_DESKTOP_STRUCTURE_ELEMENTS as u64) as usize;
    let max_depth = value
        .get("maxDepth")
        .and_then(Value::as_u64)
        .unwrap_or(MAX_DESKTOP_STRUCTURE_DEPTH as u64)
        .clamp(0, MAX_DESKTOP_STRUCTURE_DEPTH as u64) as usize;

    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
        .ok()
        .map_err(|e| e.to_string())?;
    let _apartment = ComApartment;
    let automation = create_non_focusing_automation().map_err(|error| {
        format!("UI Automation could not disable implicit target focus: {error}")
    })?;
    let root = unsafe { automation.GetRootElement() }.map_err(|e| e.to_string())?;
    let walker: IUIAutomationTreeWalker =
        unsafe { automation.ControlViewWalker() }.map_err(|e| e.to_string())?;
    let cache_request = build_structure_cache_request(&automation, false).map_err(|e| e.to_string())?;

    let origin_x = unsafe { GetSystemMetrics(SM_XVIRTUALSCREEN) };
    let origin_y = unsafe { GetSystemMetrics(SM_YVIRTUALSCREEN) };
    let width = unsafe { GetSystemMetrics(SM_CXVIRTUALSCREEN) };
    let height = unsafe { GetSystemMetrics(SM_CYVIRTUALSCREEN) };
    if width <= 0 || height <= 0 {
        return Err("Windows returned an invalid virtual-screen rectangle".into());
    }

    let mut elements = Vec::with_capacity(max_elements);
    let mut truncated = false;
    let mut next_ref = 0usize;
    let first = unsafe { walker.GetFirstChildElementBuildCache(&root, &cache_request) };
    if let Ok(child) = first {
        walk_desktop_elements(
            &walker,
            &cache_request,
            &child,
            0,
            max_depth,
            max_elements,
            &mut elements,
            &mut next_ref,
            &mut truncated,
        );
    }

    Ok(json!({
        "scope": "desktop",
        "status": if truncated { "partial" } else { "complete" },
        "screen": { "x": origin_x, "y": origin_y, "width": width, "height": height },
        "elements": elements,
        "truncated": truncated,
    }))
}

/// Reads a control-view tree rooted at one already validated HWND.  Unlike the
/// desktop snapshot this never walks sibling application windows, so a stage
/// observation cannot spend its budget on unrelated surfaces.
#[path="hit_test.rs"] mod hit_test;
#[path="eyes_editor.rs"]
pub(crate) mod editor;
pub(crate) fn focused_runtime_key() -> Option<String> {
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().ok()?;
    let _apartment = ComApartment;
    let automation = create_non_focusing_automation().ok()?;
    let element = unsafe { automation.GetFocusedElement() }.ok()?;
    serde_json::to_string(&element_runtime_id(&element)?).ok()
}

#[path="browser_viewport.rs"] mod viewport;
pub fn window_structure(value: &Value) -> Result<Value, String> {
    if value["viewportOnly"] == true { viewport::collect(value) } else { window_structure_from(value, false) }
}
pub(crate) fn window_structure_from(value: &Value, document: bool) -> Result<Value, String> {
    let handle = value
        .get("windowId")
        .and_then(Value::as_str)
        .and_then(|raw| {
            raw.strip_prefix("0x")
                .or_else(|| raw.strip_prefix("0X"))
                .and_then(|hex| usize::from_str_radix(hex, 16).ok())
                .or_else(|| raw.parse::<u64>().ok().map(|n| n as usize))
        })
        .filter(|handle| *handle != 0)
        .ok_or_else(|| "invalid window handle".to_string())?;
    let traversal_started = std::time::Instant::now();
    let mut max_elements = value.get("maxElements").and_then(Value::as_u64)
        .unwrap_or(MAX_DESKTOP_STRUCTURE_ELEMENTS as u64)
        .clamp(1, MAX_DESKTOP_STRUCTURE_ELEMENTS as u64) as usize;
    let mut max_depth = value
        .get("maxDepth")
        .and_then(Value::as_u64)
        .unwrap_or(MAX_DESKTOP_STRUCTURE_DEPTH as u64)
        .clamp(0, MAX_DESKTOP_STRUCTURE_DEPTH as u64) as usize;
    let max_duration = value.get("maxDurationMs").and_then(Value::as_u64)
        .filter(|millis| (10..=5_000).contains(millis)).map(std::time::Duration::from_millis);
    let rooted = value.get("root").is_some();
    let identity_only = value.get("identityOnly").and_then(Value::as_bool).unwrap_or(false);
    if identity_only && (!rooted || max_elements != 1 || max_depth != 0) {
        return Err("identity-only UI Automation reads must be one rooted element with depth zero".into());
    }
    let snapshot_id = value
        .get("snapshotId")
        .and_then(Value::as_str)
        .unwrap_or("native");
    if snapshot_id.is_empty()
        || snapshot_id.len() > 64
        || !snapshot_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err("invalid native observation identity".into());
    }
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
        .ok()
        .map_err(|e|crate::eyes::plan_error("CoInitializeEx",e))?;
    let _apartment = ComApartment;
    let automation = create_non_focusing_automation().map_err(|e|crate::eyes::plan_error("create_non_focusing_automation",e))?;
    let hwnd = HWND(handle as *mut core::ffi::c_void);
    let walker: IUIAutomationTreeWalker =
        unsafe { automation.ControlViewWalker() }.map_err(|e|crate::eyes::plan_error("ControlViewWalker",e))?;
    let viewport = (value["viewportOnly"] == true).then(|| viewport::bounds(hwnd)).transpose()?;
    let cache_request = if viewport.is_some() {viewport::cache(&automation)}else{build_structure_cache_request(&automation, identity_only)}.map_err(|e|crate::eyes::plan_error("build_structure_cache_request",e))?;
    let mut root = unsafe { automation.ElementFromHandleBuildCache(hwnd, &cache_request) }
        .map_err(|e|crate::eyes::plan_error("ElementFromHandleBuildCache",e))?;
    if document {
        root = super::eyes::foreground::visible_document(&automation, &root, &cache_request, max_duration)
            .map_err(|e|crate::eyes::plan_error("visible_document",e))?;
    }
    let mut path = Vec::new();
    if let Some(requested_root) = value.get("root") {
        path = serde_json::from_value::<Vec<usize>>(requested_root["path"].clone())
            .map_err(|_| "Invalid UI Automation subtree path".to_string())?;
        let runtime_id = serde_json::from_value::<Vec<i32>>(requested_root["runtimeId"].clone())
            .map_err(|_| "Invalid UI Automation subtree identity".to_string())?;
        if path.len() > MAX_DESKTOP_STRUCTURE_DEPTH || path.iter().any(|index| *index > 512)
            || path.iter().sum::<usize>() > 512 || !(1..=128).contains(&runtime_id.len())
        {
            return Err("The UI Automation subtree identity is outside inspection bounds".into());
        }
        for &index in &path {
            let stale = |_| "The UI Automation subtree root is stale".to_string();
            let mut child = unsafe { walker.GetFirstChildElementBuildCache(&root, &cache_request) }
                .map_err(stale)?;
            for _ in 0..index {
                child = unsafe { walker.GetNextSiblingElementBuildCache(&child, &cache_request) }
                    .map_err(stale)?;
            }
            root = child;
        }
        if element_runtime_id(&root).as_deref() != Some(runtime_id.as_slice()) {
            return Err("The UI Automation subtree root changed; observe the exact window again".into());
        }
        max_elements = max_elements.min(100);
        max_depth = max_depth.min(8);
    }
    let mut elements = Vec::with_capacity(max_elements);
    let mut truncated = false;
    let mut budget_exceeded = false;
    let mut next_ref = 0usize;
    let mut remaining_visits = rooted.then_some(512usize);
    let traversal_started = if viewport.is_some(){traversal_started}else{std::time::Instant::now()};
    walk_window_element(
        value["passive"].as_bool().unwrap_or(false), viewport,
        &walker,
        &cache_request,
        &root,
        0,
        max_depth,
        max_elements,
        &mut elements,
        &mut next_ref,
        &mut truncated,
        &mut path,
        snapshot_id,
        &mut remaining_visits,
        traversal_started,
        max_duration,
        &mut budget_exceeded,
    );
    Ok(json!({
        "scope": "window",
        "rooted": rooted,
        "windowId": handle.to_string(),
        "status": if truncated { "partial" } else { "complete" },
        "elements": elements,
        "truncated": truncated,
        "budgetExceeded": budget_exceeded,
    }))
}

/// Fields read per tree, and characters per field: enough to recognize an edit
/// without turning an observation into a document dump.
const MAX_FIELD_VALUES: usize = 40;
const MAX_FIELD_VALUE_CHARS: usize = 160;
fn is_value_field_role(role: &str) -> bool {
    matches!(role.to_ascii_lowercase().replace(' ', "").as_str(), "edit" | "combobox" | "document" | "spinner")
}

/// TextPattern first because its read is length-bounded inside the provider; a
/// ValuePattern read always marshals the whole value across processes.
fn editor_text(element: &IUIAutomationElement, units: i32) -> Option<String> {
    use windows::Win32::UI::Accessibility::{IUIAutomationTextPattern, UIA_TextPatternId};
    let text = unsafe { element.GetCurrentPattern(UIA_TextPatternId) }
        .and_then(|pattern| pattern.cast::<IUIAutomationTextPattern>())
        .and_then(|pattern| unsafe { pattern.DocumentRange()?.GetText(units) })
        .or_else(|_| unsafe { element.GetCurrentPattern(UIA_ValuePatternId) }
            .and_then(|pattern| pattern.cast::<IUIAutomationValuePattern>())
            .and_then(|pattern| unsafe { pattern.CurrentValue() }))
        .ok()?
        .to_string();
    Some(text)
}

fn bounded_field_value(element: &IUIAutomationElement) -> Option<String> {
    let text = editor_text(element, (MAX_FIELD_VALUE_CHARS * 2) as i32)?;
    Some(truncate_text(text.trim_end_matches(['\r', '\n']), MAX_FIELD_VALUE_CHARS))
}

/// Keyboard focus may move only inside the window the owner already has in
/// front (or its owned dialog), so this can never pull a window forward.
fn focus_within_foreground(hwnd: windows::Win32::Foundation::HWND, element: &IUIAutomationElement) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GetForegroundWindow, GA_ROOTOWNER};
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.is_invalid() || unsafe { GetAncestor(foreground, GA_ROOTOWNER) != GetAncestor(hwnd, GA_ROOTOWNER) } {
        return false;
    }
    let focused = || unsafe { element.CurrentHasKeyboardFocus() }.map(|value| value.as_bool()).unwrap_or(false);
    if focused() { return true; }
    if unsafe { element.SetFocus() }.is_err() { return false; }
    // Browsers apply UIA focus asynchronously.
    for _ in 0..15 {
        if focused() { return true; }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    false
}

fn walk_window_element(
    passive: bool, viewport: Option<windows::Win32::Foundation::RECT>,
    walker: &IUIAutomationTreeWalker,
    cache_request: &IUIAutomationCacheRequest,
    element: &IUIAutomationElement,
    depth: usize,
    max_depth: usize,
    max_elements: usize,
    elements: &mut Vec<Value>,
    next_ref: &mut usize,
    truncated: &mut bool,
    path: &mut Vec<usize>,
    snapshot_id: &str,
    remaining_visits: &mut Option<usize>,
    traversal_started: std::time::Instant,
    max_duration: Option<std::time::Duration>,
    budget_exceeded: &mut bool,
) {
    if max_duration.is_some_and(|budget| traversal_started.elapsed() >= budget) {
        *truncated = true;
        *budget_exceeded = true;
        return;
    }
    if elements.len() >= max_elements || *remaining_visits == Some(0) {
        *truncated = true;
        return;
    }
    if let Some(remaining) = remaining_visits.as_mut() { *remaining -= 1; }
    let control = unsafe { element.CachedIsControlElement() }
        .map(|v| v.as_bool())
        .unwrap_or(false);
    let offscreen = unsafe { element.CachedIsOffscreen() }
        .map(|v| v.as_bool())
        .unwrap_or(true);
    let rect = unsafe { element.CachedBoundingRectangle() }.ok();
    let visible = rect
        .as_ref()
        .is_some_and(|r| r.right > r.left && r.bottom > r.top);
    if let Some(view) = viewport {
        if depth > 0 && visible && rect.is_some_and(|r| !viewport::intersects(view,r)) {return;}
    }
    let uia_name = unsafe { element.CachedName() }
        .ok()
        .map(|v| v.to_string())
        .unwrap_or_default();
    let labeled_by = unsafe { element.CachedLabeledBy() }.ok()
        .and_then(|label| unsafe { label.CachedName() }.ok())
        .map(|value| value.to_string()).unwrap_or_default();
    let full_description = element.cast::<IUIAutomationElement6>().ok()
        .and_then(|element6| unsafe { element6.CachedFullDescription() }.ok())
        .map(|value| value.to_string()).unwrap_or_default();
    let help_text = unsafe { element.CachedHelpText() }.ok()
        .map(|value| value.to_string()).unwrap_or_default();
    let legacy_pattern = unsafe { element.GetCachedPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId) }.ok();
    let legacy_name = legacy_pattern.as_ref().and_then(|pattern| unsafe { pattern.CachedName() }.ok())
        .map(|value| value.to_string()).unwrap_or_default();
    let legacy_description = legacy_pattern.as_ref().and_then(|pattern| unsafe { pattern.CachedDescription() }.ok())
        .map(|value| value.to_string()).unwrap_or_default();
    let (label, label_source) = [
        ("uia-name", uia_name),
        ("labeled-by", labeled_by),
        ("full-description", full_description),
        ("help-text", help_text),
        ("legacy-name", legacy_name),
        ("legacy-description", legacy_description),
    ].into_iter().find(|(_, value)| !value.trim().is_empty())
      .map(|(source, value)| (value, source))
      .unwrap_or_else(|| (String::new(), "unavailable"));
    let control_type = unsafe { element.CachedControlType() }.ok();
    let localized_role = if control_type.and_then(canonical_control_type_name).is_none() {
        unsafe { element.CachedLocalizedControlType() }.ok().map(|value| value.to_string())
    } else { None };
    let role = uia_control_type_name(control_type, localized_role);
    let class_name = unsafe { element.CachedClassName() }
        .ok()
        .map(|v| v.to_string())
        .unwrap_or_default();
    let automation_id = unsafe { element.CachedAutomationId() }
        .ok()
        .map(|v| v.to_string())
        .unwrap_or_default();
    let enabled = unsafe { element.CachedIsEnabled() }
        .map(|v| v.as_bool())
        .unwrap_or(false);
    let focused = unsafe { element.CachedHasKeyboardFocus() }
        .map(|v| v.as_bool())
        .unwrap_or(false);
    let own_index = elements.len();
    if (viewport.is_none() || viewport::interactive(&role) || focused) && control && !offscreen && visible && (!label.trim().is_empty() || !role.trim().is_empty()) {
        *next_ref += 1;
        let bounds = rect.expect("visible UIA element must have bounds");
        let supports_invoke = unsafe { element.GetCachedPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) }
            .is_ok();
        let supports_select = unsafe { element.GetCachedPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) }
            .is_ok();
        let selected = unsafe { element.GetCachedPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) }
            .ok().and_then(|pattern| unsafe { pattern.CachedIsSelected() }.ok()).map(|value| value.as_bool())
            .or_else(|| unsafe { element.GetCachedPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId) }.ok()
                .and_then(|pattern| unsafe { pattern.CachedToggleState() }.ok())
                .and_then(|state| match state.0 { 0 => Some(false), 1 => Some(true), _ => None }));
        let supports_toggle = unsafe { element.GetCachedPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId) }
            .is_ok();
        let supports_legacy = legacy_pattern.as_ref()
            .and_then(|pattern| unsafe { pattern.CachedDefaultAction() }.ok())
            .is_some_and(|action| !action.to_string().trim().is_empty());
        let value_pattern = unsafe { element.GetCachedPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) }
            .ok();
        let supports_value = value_pattern.as_ref().is_some_and(|pattern| {
            unsafe { pattern.CachedIsReadOnly() }
                .map(|read_only| !read_only.as_bool())
                .unwrap_or(false)
        });
        let supports_read_value = (value_pattern.is_some()
            || unsafe { element.GetCachedPatternAs::<windows::Win32::UI::Accessibility::IUIAutomationTextPattern>(
                windows::Win32::UI::Accessibility::UIA_TextPatternId) }.is_ok())
            && unsafe { element.CachedIsPassword() }
                .map(|password| !password.as_bool())
                .unwrap_or(false);
        // A field's current contents let the agent check its own edit. Passwords
        // (and fields whose password state is unknown) are only marked hidden.
        let is_field = supports_value && is_value_field_role(&role);
        let value_hidden = is_field && unsafe { element.CachedIsPassword() }.map(|password| password.as_bool()).unwrap_or(true);
        let field_value = if !passive && (viewport.is_none() || role!="document") && is_field && !value_hidden && elements.iter().filter(|item| item["value"].is_string()).count() < MAX_FIELD_VALUES {
            bounded_field_value(element)
        } else { None };
        let scroll_state = cached_scroll_state(element);
        let supports_scroll = scroll_state.as_ref().is_some_and(|s| s["horizontal"]["scrollable"]==true || s["vertical"]["scrollable"]==true);
        let watch = if passive && is_field && !value_hidden && !focused && matches!(class_name.as_str(),"Chrome_OmniboxView"|"OmniboxViewViews")
            { value_pattern.as_ref().and_then(|v| unsafe {v.CurrentValue()}.ok()).and_then(|s|crate::eyes::foreground::watch_id(&s.to_string())) } else {None};
        elements.push(json!({
            "ref": format!("window-ui-element-{}-{}", snapshot_id, next_ref),
            "path": path,
            "label": truncate_text(&label, 160),
            "labelSource": label_source, "watchId":watch,
            "role": truncate_text(&role, 80),
            "className": truncate_text(&class_name, 120),
            "automationId": truncate_text(&automation_id, 256),
            "runtimeId": element_runtime_id(element),
            "rect": { "x": bounds.left, "y": bounds.top, "width": bounds.right - bounds.left, "height": bounds.bottom - bounds.top },
            "depth": depth, "enabled": enabled, "focused": focused, "selected": selected,
            "actions": { "invoke": supports_invoke, "select": supports_select, "toggle": supports_toggle, "legacy": supports_legacy, "setValue": supports_value, "readValue": supports_read_value, "scroll": supports_scroll },
            "scroll": scroll_state,
        }));
        if !passive && focused && supports_read_value && supports_value && editor::has_selection(element)==Some(true) { elements[own_index]["textSelection"]=json!(true); }
        if value_hidden { elements[own_index]["valueRedacted"] = json!(true); }
        if let Some(value) = field_value { elements[own_index]["value"] = json!(value); }
    }
    let emitted = own_index < elements.len();
    if depth >= max_depth {
        if unsafe { walker.GetFirstChildElementBuildCache(element, cache_request) }.is_ok() {
            *truncated = true;
            if emitted { elements[own_index]["childrenTruncated"] = json!(true); }
        }
        return;
    }
    let Ok(mut child) = (unsafe { walker.GetFirstChildElementBuildCache(element, cache_request) }) else {
        return;
    };
    let mut child_index = 0usize;
    loop {
        if elements.len() >= max_elements || *remaining_visits == Some(0) {
            *truncated = true;
            if emitted { elements[own_index]["childrenTruncated"] = json!(true); }
            return;
        }
        if max_duration.is_some_and(|budget| traversal_started.elapsed() >= budget) {
            *truncated = true;
            *budget_exceeded = true;
            if emitted { elements[own_index]["childrenTruncated"] = json!(true); }
            return;
        }
        path.push(child_index);
        walk_window_element(
            passive, viewport,
            walker,
            cache_request,
            &child,
            depth + 1,
            max_depth,
            max_elements,
            elements,
            next_ref,
            truncated,
            path,
            snapshot_id,
            remaining_visits,
            traversal_started,
            max_duration,
            budget_exceeded,
        );
        path.pop();
        child_index += 1;
        if *truncated && (elements.len() >= max_elements || *remaining_visits == Some(0)) {
            if emitted { elements[own_index]["childrenTruncated"] = json!(true); }
            return;
        }
        let Ok(next) = (unsafe { walker.GetNextSiblingElementBuildCache(&child, cache_request) }) else {
            return;
        };
        child = next;
    }
}

/// Re-resolves a window-scoped UIA ref immediately before using a semantic
/// pattern. The ref is a Control View child-index path from the exact HWND;
/// role, name, class, and AutomationId are checked again so a changed tree can
/// never silently redirect an old ref to a different control.
pub fn invoke_window_element(value: &Value) -> Result<Value, crate::InputDispatchError> {
    use windows::core::BSTR;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    use windows::Win32::UI::Accessibility::{
        ExpandCollapseState_Collapsed, ExpandCollapseState_Expanded, ExpandCollapseState_LeafNode,
        ExpandCollapseState_PartiallyExpanded, IUIAutomationElement, IUIAutomationExpandCollapsePattern,
        IUIAutomationInvokePattern, IUIAutomationLegacyIAccessiblePattern,
        IUIAutomationScrollPattern, IUIAutomationSelectionItemPattern, IUIAutomationTogglePattern,
        IUIAutomationTreeWalker, IUIAutomationValuePattern, ScrollAmount_LargeDecrement,
        ScrollAmount_LargeIncrement, ScrollAmount_NoAmount, ScrollAmount_SmallDecrement,
        ScrollAmount_SmallIncrement, UIA_ExpandCollapsePatternId, UIA_InvokePatternId, UIA_LegacyIAccessiblePatternId,
        UIA_ScrollPatternId, UIA_SelectionItemPatternId, UIA_TogglePatternId, UIA_ValuePatternId,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowThreadProcessId, IsWindow};

    let pid = value
        .get("pid")
        .and_then(Value::as_u64)
        .filter(|pid| *pid > 0 && *pid <= u32::MAX as u64)
        .ok_or_else(|| {
            crate::InputDispatchError::not_dispatched(
                "invalid process id; no semantic input was sent",
            )
        })? as u32;
    let raw_handle = value
        .get("windowId")
        .and_then(Value::as_str)
        .and_then(|raw| {
            if let Some(hex) = raw.strip_prefix("0x").or_else(|| raw.strip_prefix("0X")) {
                usize::from_str_radix(hex, 16).ok()
            } else {
                raw.parse::<u64>().ok().map(|n| n as usize)
            }
        })
        .filter(|handle| *handle != 0)
        .ok_or_else(|| {
            crate::InputDispatchError::not_dispatched(
                "invalid window handle; no semantic input was sent",
            )
        })?;
    let hwnd = HWND(raw_handle as *mut core::ffi::c_void);
    if unsafe { IsWindow(Some(hwnd)) }.0 == 0 {
        return Err(crate::InputDispatchError::not_dispatched(
            "The target window no longer exists; no semantic input was sent",
        ));
    }
    let mut actual_pid = 0u32;
    if unsafe { GetWindowThreadProcessId(hwnd, Some(&mut actual_pid)) } == 0 || actual_pid != pid {
        return Err(crate::InputDispatchError::not_dispatched(
            "The target window process changed; no semantic input was sent",
        ));
    }
    let action = value.get("action").and_then(Value::as_str).ok_or_else(|| {
        crate::InputDispatchError::not_dispatched(
            "semantic action is required; no semantic input was sent",
        )
    })?;
    let path = value.get("path").and_then(Value::as_array).ok_or_else(|| {
        crate::InputDispatchError::not_dispatched(
            "native element path is required; no semantic input was sent",
        )
    })?;
    if path.len() > MAX_DESKTOP_STRUCTURE_DEPTH {
        return Err(crate::InputDispatchError::not_dispatched(
            "native element path exceeds the observed tree depth; no semantic input was sent",
        ));
    }
    let mut path = path
        .iter()
        .map(|index| {
            index
                .as_u64()
                .and_then(|value| usize::try_from(value).ok())
                .ok_or_else(|| {
                    crate::InputDispatchError::not_dispatched(
                        "native element path contains an invalid index; no semantic input was sent",
                    )
                })
        })
        .collect::<Result<Vec<_>, _>>()?;
    let expected_role = value
        .get("expectedRole")
        .and_then(Value::as_str)
        .unwrap_or("");
    let expected_label = value
        .get("expectedLabel")
        .and_then(Value::as_str)
        .unwrap_or("");
    let expected_class = value
        .get("expectedClassName")
        .and_then(Value::as_str)
        .unwrap_or("");
    let expected_automation_id = value
        .get("expectedAutomationId")
        .and_then(Value::as_str)
        .unwrap_or("");
    if expected_role.is_empty() || (expected_label.is_empty() && expected_automation_id.is_empty() && value.get("expectedRuntimeId").is_none())
    {
        return Err(crate::InputDispatchError::not_dispatched(
            "The observed native element has insufficient identity to revalidate; no semantic input was sent",
        ));
    }

    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
        .ok()
        .map_err(|e| crate::InputDispatchError::not_dispatched(e.to_string()))?;
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() };
        }
    }
    let _apartment = Apartment;
    let automation = create_non_focusing_automation().map_err(|error| {
        crate::InputDispatchError::not_dispatched(format!(
            "UI Automation could not disable implicit target focus; no semantic input was sent: {error}"
        ))
    })?;
    let walker: IUIAutomationTreeWalker = unsafe { automation.ControlViewWalker() }
        .map_err(|e| crate::InputDispatchError::not_dispatched(e.to_string()))?;
    let mut element: IUIAutomationElement = unsafe { automation.ElementFromHandle(hwnd) }
        .map_err(|e| crate::InputDispatchError::not_dispatched(e.to_string()))?;
    for child_index in path.drain(..) {
        let mut child = unsafe { walker.GetFirstChildElement(&element) }.map_err(|_| {
            crate::InputDispatchError::not_dispatched(
                "The native element path became stale; no semantic input was sent",
            )
        })?;
        for _ in 0..child_index {
            child = unsafe { walker.GetNextSiblingElement(&child) }.map_err(|_| {
                crate::InputDispatchError::not_dispatched(
                    "The native element path became stale; no semantic input was sent",
                )
            })?;
        }
        element = child;
    }
    let control_type = unsafe { element.CurrentControlType() }.ok();
    let localized_role = if control_type.and_then(canonical_control_type_name).is_none() {
        unsafe { element.CurrentLocalizedControlType() }.ok().map(|value| value.to_string())
    } else {
        None
    };
    let role = uia_control_type_name(control_type, localized_role);
    let label = unsafe { element.CurrentName() }
        .ok()
        .map(|value| value.to_string())
        .unwrap_or_default();
    let class_name = unsafe { element.CurrentClassName() }
        .ok()
        .map(|value| value.to_string())
        .unwrap_or_default();
    let automation_id = unsafe { element.CurrentAutomationId() }
        .ok()
        .map(|value| value.to_string())
        .unwrap_or_default();
    // A control's display name can legitimately change (a document title's
    // unsaved-state marker, a live counter, status text) without the control
    // itself changing identity. A matched, non-empty automation ID is a
    // stronger, non-mutable identity signal than the name; only fall back to
    // requiring an exact name match when no automation ID is available to
    // confirm identity instead.
    let automation_id_confirmed = !expected_automation_id.is_empty()
        && truncate_text(&automation_id, 256) == expected_automation_id;
    if role != expected_role
        || (!automation_id_confirmed && truncate_text(&label, 160) != expected_label)
        || (!expected_class.is_empty() && truncate_text(&class_name, 120) != expected_class)
        || (!expected_automation_id.is_empty() && !automation_id_confirmed)
    {
        return Err(crate::InputDispatchError::not_dispatched(
            "The observed native element changed before dispatch; no semantic input was sent",
        ));
    }
    if let Some(expected) = value.get("expectedRuntimeId") {
        let expected = expected.as_array().filter(|items| !items.is_empty() && items.len() <= 128)
            .and_then(|items| items.iter().map(|item| item.as_i64().and_then(|n| i32::try_from(n).ok())).collect::<Option<Vec<_>>>())
            .ok_or_else(|| crate::InputDispatchError::not_dispatched("invalid observed UIA runtime identity; no semantic input was sent"))?;
        if element_runtime_id(&element).as_ref() != Some(&expected) {
            return Err(crate::InputDispatchError::not_dispatched("The observed UIA runtime identity changed; no semantic input was sent"));
        }
    }

    if action == "scroll" {
        let direction = value
            .get("direction")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                crate::InputDispatchError::not_dispatched("scroll direction is required")
            })?;
        let granularity = value
            .get("granularity")
            .and_then(Value::as_str)
            .unwrap_or("small");
        let increment = match (direction, granularity) {
            ("up", "small") | ("left", "small") => ScrollAmount_SmallDecrement,
            ("down", "small") | ("right", "small") => ScrollAmount_SmallIncrement,
            ("up", "large") | ("left", "large") => ScrollAmount_LargeDecrement,
            ("down", "large") | ("right", "large") => ScrollAmount_LargeIncrement,
            _ => {
                return Err(crate::InputDispatchError::not_dispatched(
                    "unsupported scroll direction or granularity",
                ))
            }
        };
        let (horizontal, vertical) = if direction == "left" || direction == "right" {
            (increment, ScrollAmount_NoAmount)
        } else {
            (ScrollAmount_NoAmount, increment)
        };
        let Ok(pattern) = (unsafe { element.GetCurrentPattern(UIA_ScrollPatternId) })
            .and_then(|pattern| pattern.cast::<IUIAutomationScrollPattern>())
        else {
            return Ok(json!({"dispatched":false,"reason":"scroll-pattern-unavailable"}));
        };
        let before = scroll_pattern_position(&pattern);
        unsafe { pattern.Scroll(horizontal, vertical) }
            .map_err(|error| crate::InputDispatchError::uncertain(error.to_string()))?;
        let after = scroll_pattern_position(&pattern);
        let axis = if direction == "left" || direction == "right" {
            "horizontal"
        } else {
            "vertical"
        };
        let moved = scroll_position_changed(Some(&before), Some(&after), axis);
        return Ok(
            json!({"dispatched":true,"mechanism":"scroll-pattern","scrollBefore":before,"scrollAfter":after,"moved":moved}),
        );
    }
    if action == "setValue" {
        let Ok(pattern) = (unsafe { element.GetCurrentPattern(UIA_ValuePatternId) })
            .and_then(|pattern| pattern.cast::<IUIAutomationValuePattern>())
        else {
            return Ok(json!({"dispatched":false,"reason":"value-pattern-unavailable"}));
        };
        if unsafe { pattern.CurrentIsReadOnly() }
            .map_err(|error| crate::InputDispatchError::not_dispatched(error.to_string()))?
            .as_bool()
        {
            return Ok(json!({"dispatched":false,"reason":"value-pattern-read-only"}));
        }
        let text = value.get("text").and_then(Value::as_str).ok_or_else(|| {
            crate::InputDispatchError::not_dispatched("replacement text is required")
        })?;
        // Only the optional, executable-scoped acceptance host enables this
        // stress barrier. Ordinary release builds compile this call out.
        #[cfg(feature = "test-fixtures")]
        fixture_dispatch_barrier(value)?;
        let move_focus = value.get("moveFocus").and_then(Value::as_bool) == Some(true);
        if move_focus { focus_within_foreground(hwnd, &element); }
        let dispatch_started = unix_nanos();
        unsafe { pattern.SetValue(&BSTR::from(text)) }
            .map_err(|error| crate::InputDispatchError::uncertain(error.to_string()))?;
        let dispatch_ended = unix_nanos();
        // A successful SetValue call is only dispatch evidence. Re-read the
        // same live UIA value before reporting that the field accepted it; do
        // not return the field contents because it may contain user data.
        let value_confirmed = unsafe { pattern.CurrentValue() }
            .map(|current| current.to_string() == text)
            .unwrap_or(false);
        let mut result = json!({"dispatched":true,"mechanism":"value-pattern","valueConfirmed":value_confirmed,
            "nativeDispatch": { "helperPid": std::process::id(), "startedUnixNanos": dispatch_started, "endedUnixNanos": dispatch_ended }});
        if move_focus { result["focused"] = json!(focus_within_foreground(hwnd, &element)); }
        if value_confirmed && value.get("includeEditPoint").and_then(Value::as_bool) == Some(true)
            && !text.is_empty() && text.len() <= 4096 {
            if let Some(point) = appended_text_point(&element, text) { result["editPoint"] = point; }
        }
        return Ok(result);
    }
    if action == "readValue" {
        use windows::Win32::UI::Accessibility::{IUIAutomationTextPattern, UIA_TextPatternId};
        let is_password = unsafe { element.CurrentIsPassword() }
            .map_err(|error| crate::InputDispatchError::not_dispatched(error.to_string()))?
            .as_bool();
        if is_password {
            return Ok(
                json!({"dispatched":false,"read":false,"redacted":true,"reason":"password-control"}),
            );
        }
        let max_chars = value
            .get("maxChars")
            .and_then(Value::as_u64)
            .filter(|value| (1..=4096).contains(value))
            .unwrap_or(512) as usize;
        let current = if let Ok(pattern) = (unsafe { element.GetCurrentPattern(UIA_ValuePatternId) })
            .and_then(|pattern| pattern.cast::<IUIAutomationValuePattern>())
        {
            unsafe { pattern.CurrentValue() }
        } else if let Ok(pattern) = (unsafe { element.GetCurrentPattern(UIA_TextPatternId) })
            .and_then(|pattern| pattern.cast::<IUIAutomationTextPattern>())
        {
            // Request enough UTF-16 units to detect truncation in the existing
            // Unicode code-point budget, including supplementary characters.
            unsafe { pattern.DocumentRange().and_then(|range| range.GetText((max_chars * 2 + 2) as i32)) }
        } else {
            return Ok(json!({"dispatched":false,"read":false,"reason":"value-pattern-unavailable"}));
        }
            .map_err(|error| crate::InputDispatchError::not_dispatched(error.to_string()))?
            .to_string();
        let caret = (value.get("includeCaret").and_then(Value::as_bool) == Some(true))
            .then(|| editor_caret_point(&element)).flatten();
        let edit_point = value.get("appendedText").and_then(Value::as_str)
            .filter(|suffix| !suffix.is_empty() && suffix.len() <= 4096 && current.ends_with(suffix))
            .and_then(|suffix| appended_text_point(&element, suffix));
        let mut characters = current.chars();
        let value: String = characters.by_ref().take(max_chars).collect();
        let truncated = characters.next().is_some();
        let focused = unsafe { element.CurrentHasKeyboardFocus() }.is_ok_and(|v| v.as_bool());
        let mut result = json!({"dispatched":false,"read":true,"value":value,"truncated":truncated,"focused":focused});
        if let Some(caret) = caret { result["caret"] = caret; }
        if let Some(point) = edit_point { result["editPoint"] = point; }
        return Ok(result);
    }
    if action != "activate" {
        return Err(crate::InputDispatchError::not_dispatched(
            "unsupported native semantic action",
        ));
    }
    let state_before = activation_state(&element);
    let mechanism;
    if let Ok(pattern) = (unsafe { element.GetCurrentPattern(UIA_InvokePatternId) })
        .and_then(|pattern| pattern.cast::<IUIAutomationInvokePattern>())
    {
        unsafe { pattern.Invoke() }
            .map_err(|error| crate::InputDispatchError::uncertain(error.to_string()))?;
        mechanism = "invoke-pattern";
    } else if let Ok(pattern) = (unsafe { element.GetCurrentPattern(UIA_SelectionItemPatternId) })
        .and_then(|pattern| pattern.cast::<IUIAutomationSelectionItemPattern>())
    {
        unsafe { pattern.Select() }
            .map_err(|error| crate::InputDispatchError::uncertain(error.to_string()))?;
        mechanism = "selection-pattern";
    } else if let Ok(pattern) = (unsafe { element.GetCurrentPattern(UIA_TogglePatternId) })
        .and_then(|pattern| pattern.cast::<IUIAutomationTogglePattern>())
    {
        unsafe { pattern.Toggle() }
            .map_err(|error| crate::InputDispatchError::uncertain(error.to_string()))?;
        mechanism = "toggle-pattern";
    } else if let Ok(pattern) = (unsafe { element.GetCurrentPattern(UIA_ExpandCollapsePatternId) })
        .and_then(|pattern| pattern.cast::<IUIAutomationExpandCollapsePattern>())
    {
        let state = unsafe { pattern.CurrentExpandCollapseState() }
            .map_err(|error| crate::InputDispatchError::not_dispatched(error.to_string()))?;
        let result = if state == ExpandCollapseState_Collapsed {
            unsafe { pattern.Expand() }
        } else if state == ExpandCollapseState_Expanded || state == ExpandCollapseState_PartiallyExpanded {
            unsafe { pattern.Collapse() }
        } else if state == ExpandCollapseState_LeafNode {
            return Ok(json!({"dispatched":false,"reason":"control-has-no-expandable-state"}));
        } else {
            return Ok(json!({"dispatched":false,"reason":"control-has-unknown-expandable-state"}));
        };
        result.map_err(|error| crate::InputDispatchError::uncertain(error.to_string()))?;
        mechanism = "expand-collapse-pattern";
    } else if let Ok(pattern) = (unsafe { element.GetCurrentPattern(UIA_LegacyIAccessiblePatternId) })
        .and_then(|pattern| pattern.cast::<IUIAutomationLegacyIAccessiblePattern>())
    {
        if unsafe { pattern.CurrentDefaultAction() }
            .ok()
            .is_some_and(|value| !value.to_string().trim().is_empty())
        {
            unsafe { pattern.DoDefaultAction() }
                .map_err(|error| crate::InputDispatchError::uncertain(error.to_string()))?;
            mechanism = "legacy-default-action";
        } else {
            return Ok(json!({"dispatched":false,"reason":"activation-pattern-unavailable"}));
        }
    } else {
        return Ok(json!({"dispatched":false,"reason":"activation-pattern-unavailable"}));
    }
    let state_after = activation_state(&element);
    let state_verification = activation_state_verification(mechanism, &state_before, &state_after);
    Ok(json!({"dispatched":true,"mechanism":mechanism,"stateVerification":state_verification}))
}

fn finite_scroll_percent(value: windows::core::Result<f64>) -> Option<f64> {
    value
        .ok()
        .filter(|value| value.is_finite() && (0.0..=100.0).contains(value))
}

/// Reads an element's scroll state from an `IUIAutomationCacheRequest`
/// fetch, where the scroll pattern and its properties were already
/// pre-fetched in the same round trip as the rest of the element. Used only
/// by the bulk tree walk; `invoke_window_element`'s live Scroll()-and-verify
/// path uses `scroll_pattern_state` directly on a freshly fetched pattern,
/// since that read must reflect state immediately before/after a live action.
fn cached_scroll_state(element: &IUIAutomationElement) -> Option<Value> {
    let pattern = unsafe { element.GetCachedPatternAs::<IUIAutomationScrollPattern>(UIA_ScrollPatternId) }.ok()?;
    let horizontal_scrollable = unsafe { pattern.CachedHorizontallyScrollable() }
        .map(|value| value.as_bool())
        .unwrap_or(false);
    let vertical_scrollable = unsafe { pattern.CachedVerticallyScrollable() }
        .map(|value| value.as_bool())
        .unwrap_or(false);
    Some(json!({
        "horizontal": {
            "scrollable": horizontal_scrollable,
            "percent": finite_scroll_percent(unsafe { pattern.CachedHorizontalScrollPercent() }),
            "viewSize": finite_scroll_percent(unsafe { pattern.CachedHorizontalViewSize() }),
        },
        "vertical": {
            "scrollable": vertical_scrollable,
            "percent": finite_scroll_percent(unsafe { pattern.CachedVerticalScrollPercent() }),
            "viewSize": finite_scroll_percent(unsafe { pattern.CachedVerticalViewSize() }),
        },
    }))
}

fn scroll_pattern_state(pattern: &IUIAutomationScrollPattern) -> Value {
    let horizontal_scrollable = unsafe { pattern.CurrentHorizontallyScrollable() }
        .map(|value| value.as_bool())
        .unwrap_or(false);
    let vertical_scrollable = unsafe { pattern.CurrentVerticallyScrollable() }
        .map(|value| value.as_bool())
        .unwrap_or(false);
    json!({
        "horizontal": {
            "scrollable": horizontal_scrollable,
            "percent": finite_scroll_percent(unsafe { pattern.CurrentHorizontalScrollPercent() }),
            "viewSize": finite_scroll_percent(unsafe { pattern.CurrentHorizontalViewSize() }),
        },
        "vertical": {
            "scrollable": vertical_scrollable,
            "percent": finite_scroll_percent(unsafe { pattern.CurrentVerticalScrollPercent() }),
            "viewSize": finite_scroll_percent(unsafe { pattern.CurrentVerticalViewSize() }),
        },
    })
}

fn scroll_pattern_position(pattern: &IUIAutomationScrollPattern) -> Value {
    let state = scroll_pattern_state(pattern);
    json!({"horizontal": state["horizontal"]["percent"], "vertical": state["vertical"]["percent"]})
}

fn scroll_position_changed(
    before: Option<&Value>,
    after: Option<&Value>,
    axis: &str,
) -> Option<bool> {
    let (Some(before), Some(after)) = (before, after) else {
        return None;
    };
    let old = before[axis].as_f64()?;
    let new = after[axis].as_f64()?;
    Some((old - new).abs() > f64::EPSILON)
}

fn walk_desktop_elements(
    walker: &IUIAutomationTreeWalker,
    cache_request: &IUIAutomationCacheRequest,
    element: &IUIAutomationElement,
    depth: usize,
    max_depth: usize,
    max_elements: usize,
    elements: &mut Vec<Value>,
    next_ref: &mut usize,
    truncated: &mut bool,
) {
    if elements.len() >= max_elements {
        *truncated = true;
        return;
    }

    let control = unsafe { element.CachedIsControlElement() }
        .map(|value| value.as_bool())
        .unwrap_or(false);
    let offscreen = unsafe { element.CachedIsOffscreen() }
        .map(|value| value.as_bool())
        .unwrap_or(true);
    let rect = unsafe { element.CachedBoundingRectangle() }.ok();
    let rect_is_visible = rect
        .as_ref()
        .is_some_and(|value| value.right > value.left && value.bottom > value.top);
    let label = unsafe { element.CachedName() }
        .ok()
        .map(|value| value.to_string())
        .unwrap_or_default();
    // CachedLocalizedControlType returns the OS display language's name
    // (e.g. French "bouton" instead of "button"), but role-based reasoning
    // elsewhere in the stack (role === "textbox", etc.) assumes English.
    // CachedControlType is a locale-independent numeric UIA constant; map
    // the common ones to the same canonical English names so role matching
    // keeps working on a non-English Windows install. Fall back to the
    // localized string for the long tail of control types.
    let control_type = unsafe { element.CachedControlType() }.ok();
    let localized_role = if control_type.and_then(canonical_control_type_name).is_none() {
        unsafe { element.CachedLocalizedControlType() }.ok().map(|value| value.to_string())
    } else { None };
    let role = uia_control_type_name(control_type, localized_role);
    let class_name = unsafe { element.CachedClassName() }
        .ok()
        .map(|value| value.to_string())
        .unwrap_or_default();
    let enabled = unsafe { element.CachedIsEnabled() }
        .map(|value| value.as_bool())
        .unwrap_or(false);
    let focused = unsafe { element.CachedHasKeyboardFocus() }
        .map(|value| value.as_bool())
        .unwrap_or(false);

    if control
        && !offscreen
        && rect_is_visible
        && (!label.trim().is_empty() || !role.trim().is_empty())
    {
        *next_ref += 1;
        let bounds = rect.expect("visible UIA element must have bounds");
        elements.push(json!({
            "ref": format!("desktop-ui-element-{}", next_ref),
            "label": truncate_text(&label, 160),
            "role": truncate_text(&role, 80),
            "className": truncate_text(&class_name, 120),
            "rect": { "x": bounds.left, "y": bounds.top, "width": bounds.right - bounds.left, "height": bounds.bottom - bounds.top },
            "depth": depth,
            "enabled": enabled,
            "focused": focused,
        }));
    }

    if depth >= max_depth {
        if unsafe { walker.GetFirstChildElementBuildCache(element, cache_request) }.is_ok() {
            *truncated = true;
        }
        return;
    }

    let Ok(mut child) = (unsafe { walker.GetFirstChildElementBuildCache(element, cache_request) }) else {
        return;
    };
    loop {
        if elements.len() >= max_elements {
            *truncated = true;
            return;
        }
        walk_desktop_elements(
            walker,
            cache_request,
            &child,
            depth + 1,
            max_depth,
            max_elements,
            elements,
            next_ref,
            truncated,
        );
        if *truncated && elements.len() >= max_elements {
            return;
        }
        let Ok(next) = (unsafe { walker.GetNextSiblingElementBuildCache(&child, cache_request) }) else {
            return;
        };
        child = next;
    }
}

fn truncate_text(value: &str, max: usize) -> String {
    value.chars().take(max).collect()
}

fn uia_control_type_name(
    control_type: Option<windows::Win32::UI::Accessibility::UIA_CONTROLTYPE_ID>,
    localized: Option<String>,
) -> String {
    control_type.and_then(canonical_control_type_name).map(str::to_owned).or(localized).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn field_contents_are_read_only_from_value_bearing_roles() {
        for role in ["Edit", "Combo Box", "ComboBox", "document", "spinner"] { assert!(is_value_field_role(role), "{role}"); }
        for role in ["button", "text", "listitem", "dataitem", "window"] { assert!(!is_value_field_role(role), "{role}"); }
    }

    #[test]
    fn activation_state_readback_checks_expected_state_and_preserves_controls_without_patterns() {
        let before = json!({ "toggleState": 0, "selected": false, "expandCollapseState": 0 });
        let expanded = json!({ "toggleState": 0, "selected": false, "expandCollapseState": 1 });
        assert_eq!(activation_state_verification("invoke-pattern", &before, &expanded).unwrap()["status"], "verified");

        let unchanged = json!({ "toggleState": 0, "selected": false, "expandCollapseState": 0 });
        assert_eq!(activation_state_verification("invoke-pattern", &before, &unchanged).unwrap()["status"], "mismatch");

        let toggle_before = json!({ "toggleState": 0 });
        let toggle_after = json!({ "toggleState": 1 });
        assert_eq!(activation_state_verification("toggle-pattern", &toggle_before, &toggle_after).unwrap()["status"], "verified");

        let selected_before = json!({ "selected": false });
        let selected_after = json!({ "selected": true });
        assert_eq!(activation_state_verification("selection-pattern", &selected_before, &selected_after).unwrap()["status"], "verified");

        assert!(activation_state_verification("invoke-pattern", &json!({}), &json!({})).is_none(),
            "controls with no exposed state-bearing pattern remain on the existing observation path");
    }

    #[test]
    fn dispatch_role_matches_observation_for_long_tail_uia_controls() {
        use windows::Win32::UI::Accessibility::{UIA_DocumentControlTypeId, UIA_PaneControlTypeId};
        assert_eq!(uia_control_type_name(Some(UIA_DocumentControlTypeId), Some("document".into())), "document");
        assert_eq!(uia_control_type_name(Some(UIA_PaneControlTypeId), Some("pane".into())), "pane");
        assert_eq!(uia_control_type_name(Some(UIA_ButtonControlTypeId), Some("bouton".into())), "button");
    }

    #[test]
    fn stage_worker_reuses_non_focusing_client_between_fresh_reads() {
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().unwrap();
        let _apartment = ComApartment;
        let session = stage_automation_session().unwrap();
        let first = create_non_focusing_automation().unwrap();
        let second = create_non_focusing_automation().unwrap();
        assert_eq!(first.as_raw(), second.as_raw());
        let config: IUIAutomation2 = second.cast().unwrap();
        assert!(!unsafe { config.AutoSetFocus() }.unwrap().as_bool());
        drop(session);
        assert_ne!(first.as_raw(), create_non_focusing_automation().unwrap().as_raw());
    }

    #[test]
    fn semantic_ui_automation_client_disables_automatic_target_focus() {
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
            .ok()
            .expect("initialize COM for the UI Automation setting check");
        struct Apartment;
        impl Drop for Apartment {
            fn drop(&mut self) {
                unsafe { CoUninitialize() };
            }
        }
        let _apartment = Apartment;

        let automation = create_non_focusing_automation().expect("create configured UIA client");
        let automation2: IUIAutomation2 = automation.cast().expect("IUIAutomation2 interface");
        assert!(
            !unsafe { automation2.AutoSetFocus() }
                .expect("read the configured AutoSetFocus value")
                .as_bool(),
            "semantic UIA calls must not automatically focus their target"
        );
    }

    #[test]
    fn scroll_progress_uses_only_the_requested_axis_and_preserves_unknown_state() {
        let before = json!({ "horizontal": 30.0, "vertical": 40.0 });
        let after = json!({ "horizontal": 30.0, "vertical": 41.0 });
        assert_eq!(
            scroll_position_changed(Some(&before), Some(&after), "vertical"),
            Some(true)
        );
        assert_eq!(
            scroll_position_changed(Some(&before), Some(&after), "horizontal"),
            Some(false)
        );
        let tiny_move = json!({ "horizontal": 30.0, "vertical": 40.000_001 });
        assert_eq!(
            scroll_position_changed(Some(&before), Some(&tiny_move), "vertical"),
            Some(true)
        );
        let unavailable = json!({ "horizontal": null, "vertical": null });
        assert_eq!(
            scroll_position_changed(Some(&unavailable), Some(&after), "vertical"),
            None
        );
    }
}

#[allow(non_upper_case_globals)]
fn canonical_control_type_name(
    control_type: windows::Win32::UI::Accessibility::UIA_CONTROLTYPE_ID,
) -> Option<&'static str> {
    match control_type {
        UIA_ButtonControlTypeId => Some("button"),
        UIA_CheckBoxControlTypeId => Some("checkbox"),
        UIA_ComboBoxControlTypeId => Some("combo box"),
        UIA_EditControlTypeId => Some("edit"),
        UIA_HyperlinkControlTypeId => Some("hyperlink"),
        UIA_ListControlTypeId => Some("list"),
        UIA_ListItemControlTypeId => Some("list item"),
        UIA_MenuItemControlTypeId => Some("menu item"),
        UIA_RadioButtonControlTypeId => Some("radio button"),
        UIA_TabItemControlTypeId => Some("tab item"),
        UIA_TreeItemControlTypeId => Some("tree item"),
        _ => None,
    }
}
