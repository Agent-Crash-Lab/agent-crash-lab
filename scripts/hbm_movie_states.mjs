// record_hbm_demo.py advances 100 ms per frame. Its second shot starts at the
// normal case's committed snapshot and follows that wafer out of the tool.
import { readFileSync } from 'node:fs';
import { buildHbmFrames, showsInspectionInset } from '../frontend/dist/hbm-flow.js';
import { inspectionState, renderInspectionGraph } from '../frontend/dist/hbm-inspection.js';

const records = JSON.parse(readFileSync(new URL('../frontend/dist/hbm-recordings.json', import.meta.url)));
const output = [];

function appendShot(scenario, startingKind, length) {
  const record = records.find(r => r.scenario === scenario && r.policy === 'recheck' && r.system === 'B1');
  const events = buildHbmFrames(record);
  let index = events.findIndex(event => event.kind === startingKind);
  let elapsed = 0;
  for (let i = 0; i < length; i++) {
    elapsed += 100;
    while (index < events.length - 1 && elapsed >= events[index].duration) {
      elapsed -= events[index].duration;
      index++;
    }
    const event = events[index];
    const model = inspectionState(record, events.slice(0, index + 1));
    const html = showsInspectionInset(event.kind) ? renderInspectionGraph(model) : '';
    output.push({ frame: output.length, kind: event.kind, model, html });
  }
}

appendShot('outside', 'transport', 240);
appendShot('within', 'snapshot', 120);
process.stdout.write(JSON.stringify(output));
