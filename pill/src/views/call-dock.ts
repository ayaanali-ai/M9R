export const callChannel="m9r-call";
export const sizeNames=["Small","Regular","Large"];
export type Place={size:number[];radius:number;corner:number;monitor?:string;drag?:number[];drop:boolean};
type Move=(request:Place)=>Promise<[string,number]>;

export function cardDock(saved:string,save:(value:string)=>void,move:Move,count=1){
  const sizes=count>1?[[330,304],[378,340],[412,378]]:[[188,320],[272,470],[412,708]];
  let index=1,corner=1,compact=false,monitor:string|undefined;
  try{
    const record=JSON.parse(saved);
    if([0,1,2].includes(record.index))index=record.index;
    if([0,1,2,3].includes(record.corner))corner=record.corner;
    if(typeof record.monitor==="string")monitor=record.monitor;
    compact=record.compact===true;
  }catch{ /* First call or discarded preferences. */ }
  const nearest=(delta:number)=>{
    const width=sizes[index][0]+delta;
    const distance=(i:number)=>Math.abs(sizes[i][0]-width);
    return [0,1,2].reduce((a,b)=>distance(a)<=distance(b)?a:b);
  };
  let previous=saved,landing:Promise<void>|undefined;
  function place(drag?:number[],drop=false){
    // SetWindowPos can deliver Moved before the drop's IPC reply reaches this window.
    if(landing)return landing;
    if(drop)return landing=apply(drag,true).finally(()=>{landing=undefined;});
    return apply(drag,false);
  }
  async function apply(drag:number[]|undefined,drop:boolean){
    const [screen,at]=await move({size:compact?[377,138]:sizes[index],radius:compact?22:index?40:36,monitor,corner,drag,drop});
    if(drag)return;
    if(drop||!monitor)monitor=screen;
    if(drop)corner=at;
    const value=JSON.stringify({monitor,corner,index,compact});
    if(previous!==value){save(value);previous=value;}
  }
  return {place,nearest,get compact(){return compact;},get index(){return index;},get corner(){return corner;},
    resize(delta?:number){index=delta===undefined?(index+1)%3:nearest(delta);return place();},
    toggle(){compact=!compact;return place();},
    snap(x:number,y:number){corner=(x<0?0:x>0?1:corner&1)+(y<0?0:y>0?2:corner&2);return place();}
  };
}
export type Dock=ReturnType<typeof cardDock>;
