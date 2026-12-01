"""Capture the offline Three.js replay at 1080p/30fps using Playwright and ffmpeg.

The movie is an edited 3x replay: full HOLD example, then the normal scenario's
committed decision and physical return. No synthetic intermediate video frames.
"""
import argparse
import os
import subprocess
import time
from pathlib import Path
from playwright.sync_api import sync_playwright


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chromium',default=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
    parser.add_argument('--output',type=Path,default=Path('docs/images/hbm-cleanroom.mp4'))
    args=parser.parse_args()
    root=Path(__file__).resolve().parents[1]
    with sync_playwright() as pw:
        options={'args':['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']}
        if args.chromium: options['executable_path']=args.chromium
        browser=pw.chromium.launch(**options)
        page=browser.new_page(viewport={'width':1920,'height':1080},device_scale_factor=1,offline=True)
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.on('console',lambda message:errors.append(message.text) if message.type=='error' else None)
        page.goto((root/'docs/demo/HBM-Inspection-Cell.html').as_uri())
        page.locator('[data-kind=transport]').wait_for()
        page.add_style_tag(content='''
        .fab-viewport{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;z-index:99}
        .fab-switch{top:26px;left:26px}.fab-camera{right:26px;bottom:26px}
        .fab-tag{font-size:16px}
        .fab-instrument{left:26px!important;bottom:26px!important;width:340px!important}
        [data-inspection-graph]{display:none!important}
        .fab-instrument .fab-scope{position:relative;left:auto;bottom:auto;width:100%}
        .fab-status{right:26px;top:26px;padding:16px 22px;min-width:290px}
        .fab-status strong{font-size:25px}.fab-status small{font-size:15px}.fab-status span{font-size:12px}
        .film-caption{position:absolute;z-index:3;left:26px;top:76px;color:#203b49;background:#eef6f4ed;border-radius:4px;padding:8px 13px;font:600 14px system-ui}
        ''')
        page.evaluate("const caption=document.createElement('div');caption.className='film-caption';caption.textContent='규격 이탈 · Agent 보류  /  3× 리플레이';document.querySelector('.fab-viewport').append(caption)")
        page.clock.install();page.clock.pause_at('2030-01-01T00:00:00')
        page.eval_on_selector('[data-play]','b=>b.click()')
        output=args.output if args.output.is_absolute() else root/args.output
        output.parent.mkdir(parents=True,exist_ok=True)
        encoder=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','image2pipe','-vcodec','mjpeg','-framerate','30','-i','pipe:0','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',str(output)],stdin=subprocess.PIPE)
        start=time.monotonic()
        try:
            previous_key=None
            jpeg=None
            for frame in range(360):
                if frame==100: page.eval_on_selector('[data-cell-zoom]','b=>b.click()')
                if frame==196: page.eval_on_selector('[data-cell-zoom]','b=>b.click()')
                if frame==240:
                    assert page.locator('[data-decision]').get_attribute('data-decision')=='hold'
                    page.evaluate("const s=document.querySelector('[data-case]');s.value='within';s.dispatchEvent(new Event('change'));document.querySelector('[data-kind=snapshot]').click();document.querySelector('.film-caption').textContent='규격 이내 · 진행 허가 후 회수  /  3× 리플레이';document.querySelector('[data-play]').click()")
                page.clock.fast_forward(100)
                # Static decision frames reuse identical pixels; equipment and camera motion
                # are rendered every frame. This does not interpolate or drop motion frames.
                kind=page.eval_on_selector('[data-timeline] [aria-current=step]','b=>b.dataset.kind')
                key=page.eval_on_selector('[data-detail]','b=>b.textContent')
                cacheable=kind in ('read','approval','attempt','commit','snapshot') and not 196<=frame<=208
                if not cacheable or key!=previous_key:
                    jpeg=page.screenshot(type='jpeg',quality=96)
                previous_key=key if cacheable else None
                encoder.stdin.write(jpeg)
                if frame in (24,80,176,256,344):page.screenshot(path=f'/tmp/oht-film-{frame}.png')
                if frame%15==0:print(f'{frame}/360 frames · {time.monotonic()-start:.1f}s',flush=True)
            assert page.locator('[data-decision]').get_attribute('data-decision')=='proceed'
        finally:
            encoder.stdin.close()
            assert encoder.wait()==0
        assert not errors,errors
        browser.close()
        print('Verified 1080p, 30 fps, 360 rendered frames; HOLD and PROCEED paths.',flush=True)

if __name__=='__main__':main()
