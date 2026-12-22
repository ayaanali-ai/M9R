//! Directional frame evidence. Focus, caret and video changes alone are not scrolling.
use super::*;
use crate::{InputDispatchError as Error,win32};
use std::{collections::HashMap,hash::{DefaultHasher,Hash,Hasher}};

fn stripes(pixels:&[u8],w:usize,h:usize,horizontal:bool)->Vec<u64>{
    let (length,width)=if horizontal{(w,h)}else{(h,w)};
    (length/10..length-length/20).map(|i|{
        let mut hash=DefaultHasher::new();
        for j in (width/10..width-width/10).step_by((width/200).max(1)){
            let index=if horizontal{j*w+i}else{i*w+j};
            hash.write(&pixels[index*4..index*4+3]);
        }
        hash.finish()
    }).collect()
}

fn moved(before:&[u64],after:&[u64],forward:bool)->bool{
    if before.len()!=after.len() || before==after{return false;}
    let mut positions=HashMap::new();
    for (i,&v) in before.iter().enumerate(){
        positions.entry(v).and_modify(|old|*old=None).or_insert(Some(i));
    }
    let mut votes=HashMap::new();
    for (i,v) in after.iter().enumerate(){
        if let Some(&Some(index))=positions.get(v){
            if index!=i && (index>i)==forward{
                let n=votes.entry(index.abs_diff(i)).or_insert(0);
                *n+=1;
                if *n>=6{return true;}
            }
        }
    }
    false
}

pub(crate) fn verified(window:usize,pid:u32,x:i32,y:i32,amount:i32,horizontal:bool,retry:Option<&str>)->Result<Option<String>,Error>{
    let hwnd=HWND(window as _);
    let foreground=||unsafe{GetForegroundWindow()};
    let previous=foreground();
    let capture=move ||{
        let (_,w,h,pixels)=crate::native_screenshot::window_pixels(window)?;
        Ok::<_,String>(stripes(&pixels,w as _,h as _,horizontal))
    };
    let before=capture()?;
    let mut hash=DefaultHasher::new();
    (window,pid,x,y,amount,horizontal,previous.0 as usize,&before).hash(&mut hash);
    let stamp=hash.finish().to_string();
    let unchanged=||Error::uncertain("No verified viewport movement. Inspect the scroll boundary.");
    let post=||win32::post_scroll_to_window(window,pid,x,y,amount,horizontal);
    let forward=if horizontal{amount>0}else{amount<0};
    let check=|started:Instant|{
        let (tx,rx)=std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move||{
            let mut stable=true;
            for delay in [38,52,65]{
                std::thread::sleep(Duration::from_millis(delay));
                if started.elapsed()>=Duration::from_millis(235){return;}
                let Ok(after)=capture() else{return};
                if moved(&before,&after,forward){let _=tx.send((true,false));return;}
                stable &= before==after;
            }
            let _=tx.send((false,stable));
        });
        match rx.recv_timeout(Duration::from_millis(245).saturating_sub(started.elapsed())){
            Ok((true,_))=>Ok(None),
            Ok((false,true)) if retry.is_none() && previous!=hwnd && previous==foreground()=>Ok(Some(stamp.clone())),
            _=>Err(unchanged())
        }
    };
    if retry.is_none(){post()?;return check(Instant::now());}
    if retry!=Some(stamp.as_str()) || previous==hwnd || previous.0.is_null(){return Err(unchanged());}
    let monitor=win32::physical_input_epoch().is_err();
    if monitor{win32::start_physical_input_monitor()?;}
    let result=(||{
        let epoch=win32::physical_input_epoch()?;
        let started=Instant::now();
        let _guard=slice::Slice::lock(started+Duration::from_millis(50))?;
        if foreground()!=previous{return Err(unchanged());}
        let current=||win32::physical_input_epoch()==Ok(epoch);
        win32::try_raise_to_foreground(window as _);
        let outcome=(||{
            if !current() || started.elapsed()>Duration::from_millis(80) || focus(hwnd,pid).is_none(){return Err(unchanged());}
            post()?;
            check(started)
        })();
        if current() && foreground()==hwnd{win32::try_raise_to_foreground(previous.0);}
        outcome
    })();
    if monitor{let _=win32::stop_physical_input_monitor();}
    result
}

#[test]
fn cut7_phantom_and_directional_scroll(){
    let start:Vec<_>=(1..100).collect();
    let mut changed=start.clone();
    changed[35]=900;
    assert!(!moved(&start,&start,true));
    assert!(!moved(&start,&changed,true));
    let end:Vec<_>=(16..115).collect();
    assert!(moved(&start,&end,true));
    assert!(!moved(&start,&end,false));
}
