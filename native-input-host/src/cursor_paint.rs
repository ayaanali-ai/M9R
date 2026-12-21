// Included inside cursor_overlay::win. The face, flag and chip use the
// existing geometry. The provider pixels come from scripts/cursor-badges.mjs.
use windows::Win32::Graphics::Direct2D::{ID2D1Bitmap,D2D1_BITMAP_PROPERTIES,D2D1_BITMAP_INTERPOLATION_MODE_LINEAR};
use windows::Win32::Graphics::Direct2D::Common::D2D_SIZE_U;


#[test]
fn cut5_glide_uses_sixty_frame_deadlines() {
    let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
    let start = Instant::now();
    let mut pending = PendingFrame(true);
    assert!(apply_command_at(&state, r#"{"cmd":"upsert","id":"a","x":50,"y":70}"#, start));
    assert!(apply_command_at(&state, r#"{"cmd":"upsert","id":"a","x":1700,"y":870,"action":"click"}"#, start));
    let agents = presentation_snapshot(&state, &mut pending);
    let mut frames = 0;
    let mut tick = start;
    while tick < start + Duration::from_millis(250) && animation_needs_frame(&agents,tick,tick) {
        frames += 1;
        tick += FRAME_INTERVAL;
    }
    assert_eq!(frames, 15, "a quarter second of the long glide at 60 Hz");
    assert!((FRAME_INTERVAL * 60).abs_diff(Duration::from_secs(1)) < Duration::from_micros(1));
}

#[test]
fn cut5_paints_native_provider_badges_and_target_cues(){
    let (w,h)=(540,380);
    let state: SharedState=Arc::new(Mutex::new(HashMap::new()));
    let now=Instant::now();
    for (i,(name,color)) in [
        ("Codex",[105,174,255]),("Claude",[247,146,103]),("OpenCode",[162,156,238]),
        ("Gemini",[88,178,233]),("Hermes",[239,190,96])
    ].into_iter().enumerate(){
        let y=20+i*70;
        for (x,action) in [(32,"type"),(320,if i%2==0{"click"}else{"scroll"})]{
            let event=serde_json::json!({"cmd":"upsert","id":format!("{name}-{x}"),"label":name,"color":color,
                "x":x,"y":y,"action":action,"rect":{"x":x-48,"y":y-16,"width":96,"height":32}});
            assert!(apply_command_at(&state,&event.to_string(),now));
        }
    }
    let renderer=Renderer::new().unwrap();
    let dib=create_dib(w,h);
    let agents=state.lock().unwrap();
    renderer.render(dib.hdc,w,h,&agents,now+Duration::from_millis(85)).unwrap();
    let px=dib.pixels();
    assert!(renderer.badges.get().is_some());
    let bounds=RECT{left:0,top:0,right:w,bottom:h};
    for agent in agents.values(){
        assert!(waypoint_ink(&dib,bounds,agent));
        assert!(!waypoint_ink(&dib,RECT::default(),agent));
    }
    for i in 0..5 {
        let alpha=|x:usize,y:usize|px[4*(y*w as usize+x)+3];
        assert!((40..59).any(|y|(47..84).any(|x|alpha(x,y+i*70)>190)));
        if i%2==0 {assert!(alpha(272,i*70+20)>0);}
    }
    if let Ok(path)=std::env::var("M9R_CURSOR_PREVIEW"){
        write_png(&path,w,h,px,|_,_|Some((32,35,41)));
    }
}
// A successful UpdateLayeredWindow may be an all-transparent clear. Require
// visible ink at the arrived marker and, during typing, its provider badge.
fn waypoint_ink(dib:&DibBuffer,bounds:RECT,agent:&AgentState)->bool{
    if agent.motion.action.is_empty(){return true;}
    let ink=|dx:f32,dy:f32|{
        let x=agent.x.round() as i32+dx as i32;
        let y=agent.y.round() as i32+dy as i32;
        if x<bounds.left || x>=bounds.right || y<bounds.top || y>=bounds.bottom{return false;}
        let index=((y-bounds.top)*dib.w+x-bounds.left) as usize;
        dib.pixels()[index*4+3]>100
    };
    ink(13.0,15.0) && (agent.motion.badge(&agent.label).is_none() || ink(CHIP_OFFSET_X+14.0,CHIP_OFFSET_Y+12.0))
}
impl Renderer {
    fn atlas(&self)->R<ID2D1Bitmap>{
        if let Some(atlas)=self.badges.get(){return Ok(atlas.clone());}
        let pixels=include_bytes!("cursor_badges.bgra");
        let rt:&ID2D1RenderTarget=&self.rt;
        let atlas=unsafe{rt.CreateBitmap(D2D_SIZE_U{width:32,height:160},Some(pixels.as_ptr().cast()),128,
            &D2D1_BITMAP_PROPERTIES{dpiX:96.0,dpiY:96.0,pixelFormat:D2D1_PIXEL_FORMAT{
                format:DXGI_FORMAT_B8G8R8A8_UNORM,alphaMode:D2D1_ALPHA_MODE_PREMULTIPLIED}})}?;
        let _=self.badges.set(atlas.clone());
        Ok(atlas)
    }

        fn draw_agent(&self, frame: &FrameAgent<'_>, origin: (i32, i32), now: Instant) -> R<()> {
            unsafe {
                let rt: &ID2D1RenderTarget = &self.rt;
                let agent = frame.agent;
                let (ox, oy) = (agent.x - origin.0 as f32, agent.y - origin.1 as f32);
                let opacity=agent.motion.alpha(now);
                let t=agent.action_cue_at.and_then(|start|now.checked_duration_since(start))
                    .map(|d|d.as_secs_f32()*1000.0/ACTION_CUE_MS as f32).filter(|t|*t<1.0);
                let mut press=1.0;
                let mut typing=0.0;
                if let Some(t)=t{
                    rt.SetTransform(&Matrix3x2::identity());
                    let fade=(1.0-t)*opacity;
                    let ink=rt.CreateSolidColorBrush(&col(agent.color,0.78*fade),None)?;
                    match agent.motion.action.as_str(){
                        "type"=>typing=(t*5.0).min(1.0).min((1.0-t)*4.0),
                        "scroll"=>{
                            let sign=agent.motion.direction;
                            let y=oy+sign*(8.0+9.0*ease_out_cubic(t));
                            for dx in [-5.0,5.0]{
                                rt.DrawLine(v2(ox-12.0+dx,y),v2(ox-12.0,y+sign*4.0),&ink,2.0,&self.round);
                            }
                        }
                        _=>{
                            let radius=5.0+17.0*ease_out_cubic(t);
                            if !agent.still{press=1.0-0.08*(std::f32::consts::PI*(t*1.8).min(1.0)).sin();}
                            rt.DrawEllipse(&D2D1_ELLIPSE{point:v2(ox,oy),radiusX:radius,radiusY:radius},&ink,2.0,None::<&ID2D1StrokeStyle>);
                            if let Some([x,y,w,h])=agent.motion.bounds{
                                let box_=rrect(x-origin.0 as f32,y-origin.1 as f32,w,h,6.0);
                                rt.FillRoundedRectangle(&box_,&rt.CreateSolidColorBrush(&col(agent.color,0.08*fade),None)?);
                                rt.DrawRoundedRectangle(&box_,&ink,1.5,None::<&ID2D1StrokeStyle>);
                            }
                        }
                    }
                }
                let s=MARKER_SIZE*press/100.0;
                let base = Matrix3x2::scale(s, s) * Matrix3x2::translation(ox, oy);
                let under = Matrix3x2::translation(3.0, 6.0) * base;

                // --- marker -------------------------------------------------
                // drop-shadow(0 6px 10px rgba(0,0,0,.35)) of body + underside.
                self.shadow((ox, oy, MARKER_SIZE + 4.0, MARKER_SIZE + 6.0), 5.0, (0.0, 6.0), 0.35 * opacity, |t, shift, b| {
                    self.fill_flag(t, under * shift, b);
                    self.fill_flag(t, base * shift, b);
                    Ok(())
                })?;
                let dark = rt.CreateSolidColorBrush(&col(agent.dark, opacity), None)?;
                let body = rt.CreateSolidColorBrush(&col(agent.color, opacity), None)?;
                self.fill_flag(rt, under, &dark.cast()?);
                self.fill_flag(rt, base, &body.cast()?);
                let hl = rt.CreateSolidColorBrush(&col(WHITE, 0.22 * opacity), None)?;
                rt.SetTransform(&base);
                rt.DrawGeometry(&self.highlight, &hl, 5.0, &self.round);

                // --- face, tilted along the marker's diagonal ---------------
                let white = rt.CreateSolidColorBrush(&col(WHITE, opacity), None)?;
                let tilt = Matrix3x2::rotation_around(FACE_TILT_DEG, v2(FACE_PIVOT.0, FACE_PIVOT.1)) * base;
                let blinking = agent.blink_until.map(|u| now < u).unwrap_or(false);
                let squash = if blinking { 0.1 } else { 1.0 };
                rt.SetTransform(&(Matrix3x2::scale_around(1.0, squash, v2(48.0, 45.0)) * tilt));
                for cx in [39.0, 57.0] {
                    rt.FillEllipse(&D2D1_ELLIPSE { point: v2(cx, 45.0), radiusX: 3.6, radiusY: 4.8 }, &white);
                }
                rt.SetTransform(&tilt);
                rt.DrawGeometry(&self.mouth, &white, 4.0, &self.round);
                rt.SetTransform(&Matrix3x2::identity());

                // --- label chip ---------------------------------------------
                let chip_x = ox + CHIP_OFFSET_X;
                let chip_y = oy + CHIP_OFFSET_Y;
                let label = &frame.label;
                let provider=agent.motion.badge(&agent.label);
                let space=if provider.is_some(){21.0*typing}else{0.0};
                let (chip_w,chip_h)=(frame.chip_w+space+22.0*typing,frame.chip_h);
                let chip = rrect(chip_x, chip_y, chip_w, chip_h, chip_h / 2.0);
                self.shadow((chip_x, chip_y, chip_w, chip_h), 7.0, (0.0, 6.0), 0.25 * opacity, |t, shift, b| {
                    t.SetTransform(&shift);
                    t.FillRoundedRectangle(&chip, b);
                    Ok(())
                })?;
                rt.SetTransform(&Matrix3x2::identity());
                // No backdrop blur is possible on a layered window (we never
                // see the desktop pixels), so a darker panel base under the
                // 30% agent tint stands in for the frosted look and keeps
                // white text legible on any background.
                let chip_base = rt.CreateSolidColorBrush(&col(PANEL, (0.55+0.35*typing)*opacity), None)?;
                let chip_tint = rt.CreateSolidColorBrush(&col(agent.color, 0.34*opacity), None)?;
                let chip_edge = rt.CreateSolidColorBrush(&col(agent.color, 0.75*opacity), None)?;
                rt.FillRoundedRectangle(&chip, &chip_base);
                rt.FillRoundedRectangle(&chip, &chip_tint);
                let edge = rrect(chip_x + 0.5, chip_y + 0.5, chip_w - 1.0, chip_h - 1.0, (chip_h - 1.0) / 2.0);
                rt.DrawRoundedRectangle(&edge, &chip_edge, 1.0, None::<&ID2D1StrokeStyle>);
                if typing>0.0{
                    if let Some(index)=provider{
                        let src=rect(0.0,index as f32*32.0,32.0,32.0);
                        let dest=rect((chip_x+5.0).round(),(chip_y+chip_h*0.5-9.5).round(),19.0,19.0);
                        rt.DrawBitmap(&self.atlas()?,Some(&dest),typing*opacity,D2D1_BITMAP_INTERPOLATION_MODE_LINEAR,Some(&src));
                    }
                    for i in 0..3{
                        let wave=(t.unwrap()*7.0-i as f32*1.25).sin();
                        let pin=v2(chip_x+chip_w-20.0+i as f32*5.0,chip_y+chip_h*0.5+wave);
                        rt.FillEllipse(&D2D1_ELLIPSE{point:pin,radiusX:1.5,radiusY:1.5},
                            &rt.CreateSolidColorBrush(&col(WHITE,typing*opacity),None)?);
                    }
                }
                rt.DrawTextLayout(v2(chip_x + 10.0 + space, chip_y + (chip_h - label.h) / 2.0), &label.layout, &white, D2D1_DRAW_TEXT_OPTIONS_NONE);

                // --- working dots -------------------------------------------
                if let Some(elapsed) = now.checked_duration_since(thinking_start(agent)) {
                    let start_x = chip_x + chip_w + 10.0;
                    let y = chip_y + chip_h / 2.0;
                    for index in 0..3 {
                        let phase = elapsed.as_secs_f32() * 5.0 - index as f32 * 0.9;
                        let opacity = (0.52 + phase.cos() * 0.26)*opacity;
                        let dot = D2D1_ELLIPSE {
                            point: v2(start_x + index as f32 * 7.0, y), radiusX: 2.5, radiusY: 2.5,
                        };
                        rt.FillEllipse(&dot, &rt.CreateSolidColorBrush(&col(agent.color, opacity), None)?);
                        rt.DrawEllipse(&dot, &rt.CreateSolidColorBrush(&col(PANEL, opacity), None)?, 0.7, None::<&ID2D1StrokeStyle>);
                    }
                }
                Ok(())
            }
        }
}
