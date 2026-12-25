"""Makes the JSPARK Forge make-run GIF from screenshots of the build board.

The frames are real: each is the board (.jspark-forge/board.html) as a make run with the expert team left it, copied
every 30 seconds during the run and photographed by shoot_board_frames.js. Nothing is drawn or added here.

Usage: python make_team_gif.py <folder with f-001.png ...> <output .gif>
"""
import glob
import os
import sys
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
W = 960
files = sorted(glob.glob(os.path.join(SRC, 'f-*.png')))
frames = []
for f in files:
    im = Image.open(f).convert('RGB')
    im = im.resize((W, round(im.height * W / im.width)), Image.LANCZOS)
    frames.append(im.quantize(colors=64, method=Image.MEDIANCUT, dither=Image.NONE))
durations = [900] * len(frames)
durations[0] = 1800
durations[-1] = 5000
frames[0].save(OUT, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True)
print(len(frames), 'frames', os.path.getsize(OUT) // 1024, 'KB')
