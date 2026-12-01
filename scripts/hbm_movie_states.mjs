// Matches record_hbm_demo.py: 30 fps, 100 ms simulation steps (3x),
// HOLD from frame 0, normal scenario's snapshot from frame 240.
import {readFileSync} from 'node:fs';
import {buildHbmFrames} from '../frontend/dist/hbm-flow.js';
import {inspectionState,renderInspectionPanel} from '../frontend/dist/hbm-inspection.js';
const records=JSON.parse(readFileSync(new URL('../frontend/dist/hbm-recordings.json',import.meta.url)));
const output=[];
for(let i=0;i<360;i++){
 const record=records.find(r=>r.scenario===(i<240?'outside':'within') && r.policy==='recheck' && r.system==='B1');
 const frames=buildHbmFrames(record);
 let time=((i<240?i:i-240)+1)*100;
 if(i>=240)time+=frames.slice(0,frames.findIndex(e=>e.kind==='snapshot')).reduce((sum,e)=>sum+e.duration,0);
 let cursor=0;
 while(cursor<frames.length-1 && time>=frames[cursor].duration){time-=frames[cursor].duration;cursor++;}
 const complete=time>=frames[cursor].duration;
 const model=inspectionState(record,frames.slice(0,cursor+1),complete);
 output.push({frame:i,kind:frames[cursor].kind,model,html:renderInspectionPanel(model)});
}
process.stdout.write(JSON.stringify(output));
