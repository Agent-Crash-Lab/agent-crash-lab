"""Add a synchronized 480px inspection table beside the unchanged 1080p scene.

Requires ffmpeg, Node.js and Python Playwright. The input must follow the cut
schedule in record_hbm_demo.py (12s, 30fps, 3x, normal case at frame 240).
"""
import argparse,hashlib,json,os,subprocess,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
def main():
 p=argparse.ArgumentParser(description=__doc__)
 p.add_argument('--source',type=Path,default=ROOT/'docs/images/hbm-cleanroom.mp4')
 p.add_argument('--output',type=Path,default=ROOT/'docs/images/hbm-inspection-status.mp4')
 p.add_argument('--chromium',default=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
 args=p.parse_args()
 info=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',str(args.source)]))['streams'][0]
 assert (info['width'],info['height'],info['avg_frame_rate'],info['nb_frames'])==(1920,1080,'30/1','360'), 'Unexpected source movie schedule/size'
 frames=json.loads(subprocess.check_output(['node',str(ROOT/'scripts/hbm_movie_states.mjs')]))
 assert frames[239]['model']['decision']['state']=='hold'
 assert frames[240]['model']['decision']['state']=='proceed'
 assert frames[-1]['model']['stages'][-1]['status']=='완료'
 css=(ROOT/'frontend/dist/hbm-inspection.css').read_text()
 with tempfile.TemporaryDirectory(prefix='hbm-status-') as directory:
  directory=Path(directory);cache={}
  with sync_playwright() as pw:
   options={'args':['--no-sandbox','--disable-dev-shm-usage']}
   if args.chromium:options['executable_path']=args.chromium
   browser=pw.chromium.launch(**options)
   page=browser.new_page(viewport={'width':480,'height':1080},device_scale_factor=1,offline=True)
   errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   for frame in frames:
    html=frame['html'];key=hashlib.sha256(html.encode()).hexdigest();target=directory/f"{frame['frame']:04d}.png"
    if key in cache:os.link(cache[key],target)
    else:
     page.set_content('<!doctype html><meta charset="utf-8"><style>body{margin:0}'+css+'</style>'+html)
     page.evaluate('document.fonts.ready')
     assert page.evaluate('document.documentElement.scrollHeight')==1080,'Panel overflow'
     page.screenshot(path=str(target));cache[key]=target
    if frame['frame'] in [80,176,220,256,359]:
     subprocess.run(['ffmpeg','-loglevel','error','-y','-ss',str(frame['frame']/30),'-i',str(args.source),'-i',str(target),'-filter_complex','[1:v][0:v]hstack=inputs=2','-frames:v','1',f"/tmp/hbm-status-{frame['frame']}.png"],check=True)
   assert not errors,errors
   browser.close()
  args.output.parent.mkdir(parents=True,exist_ok=True)
  subprocess.run(['ffmpeg','-loglevel','error','-y','-framerate','30','-start_number','0','-i',str(directory/'%04d.png'),'-i',str(args.source),'-filter_complex','[0:v][1:v]hstack=inputs=2[v]','-map','[v]','-frames:v','360','-c:v','libx264','-preset','fast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart',str(args.output)],check=True)
 print(json.dumps({'output':str(args.output),'frames':len(frames),'unique_panel_states':len(cache),'size':[2400,1080],'source_sha256':hashlib.sha256(args.source.read_bytes()).hexdigest()}),flush=True)
if __name__=='__main__':main()
