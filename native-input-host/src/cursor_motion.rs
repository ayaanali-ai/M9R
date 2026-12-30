//! Per-marker feedback. No timer or input queue here: the existing frame loop
//! owns animation, and the existing marker queue advances after presentation.
use super::*;
const FADE:Duration=Duration::from_millis(185);

#[derive(Clone,Default,Debug)]
pub(super) struct Motion{
    pub rapid_click:bool,
    pub action:String,
    pub bounds:Option<[f32;4]>,
    pub direction:f32,
    pub fading:Option<Instant>,
}
impl Motion{
    pub fn parse(value:&Value)->Self{
        let r=&value["rect"];
        let n=|k:&str| r[k].as_f64().map(|v|v as f32).filter(|v|v.is_finite() && v.abs()<=65536.0);
        let bounds=(||Some([n("x")?,n("y")?,n("width")?,n("height")?]))().filter(|v|v[2]>0.0 && v[3]>0.0);
        Self{rapid_click:false,action:value["action"].as_str().unwrap_or_default().into(),bounds,
            direction:if value["direction"]== -1 {-1.0}else{1.0},fading:None}
    }
    pub fn alpha(&self,now:Instant)->f32{
        self.fading.map_or(1.0,|start|1.0-ease_out_cubic((now.saturating_duration_since(start).as_secs_f32()/FADE.as_secs_f32()).min(1.0)))
    }
    pub fn badge(&self,label:&str)->Option<usize>{
        if self.action!="type"{return None;}
        let key=label.split_whitespace().next()?.to_ascii_lowercase();
        ["codex","claude","opencode","gemini","hermes"].iter().position(|&id|id==key)
    }
}
impl AgentState{
    pub(super) fn awaiting_frame(&self,now:Instant)->bool{
        if self.motion.fading.is_some(){return true;}
        if self.motion.action.is_empty() || self.motion.rapid_click{return false;}
        let arrival=self.anim_start+Duration::from_secs_f32(self.anim_duration_ms/1000.0);
        let hold=match self.motion.action.as_str(){"type"=>135,"click"|"scroll"|"reflex"=>80,_=>0};
        now<arrival+Duration::from_millis(hold)
    }
}
#[test]
fn cut5_badges_follow_their_own_agent_and_fade(){
    let now=Instant::now();
    let mut motion=Motion::parse(&serde_json::json!({"action":"type"}));
    for (i,name) in ["Codex","Claude","OpenCode","Gemini","Hermes"].iter().enumerate(){
        assert_eq!(motion.badge(name),Some(i));
    }
    motion.fading=Some(now);
    assert_eq!(motion.alpha(now),1.0);
    assert!((0.01..0.99).contains(&motion.alpha(now+FADE/2)));
    assert_eq!(motion.alpha(now+FADE),0.0);
}
