# The 3D scenes in the demo video

Source of the 30-second 3D part (0:09 to 0:39) of `pitch/Fall-Guard-demo-realistic.mp4`. It is a **visualisation: simulated, not real footage**, and every frame says so. The rider is invented and computer-made. No real person and no real crash is shown.

What it shows follows the code: detection arms above 15 km/h, a lean of 60 degrees or more followed by stillness (`lib/detector.js`), a 20-second countdown, then the SOS with a main hospital and two backups. The phone screens in these scenes are redrawn from the app and say so. From 0:39 on, every app and desk screen is a screenshot of the real build, taken by this repository's CI (`screens-main` branch) and laid out by `pitch/video/make_video.py`.

| File | What it does |
|---|---|
| `hm.py`, `pose.py`, `face.py`, `rider.py` | The rider: MakeHuman body, pose, skin, hair, clothes, helmet |
| `scooter.sculta` | The scooter, modelled in Sculta and exported to `sc/s.glb` |
| `world.py`, `mt.py` | Street, wet road, pothole, lights, camera and rendering (Mitsuba 3 path tracing, noise removal) |
| `shots.py`, `render.sh` | The shots and the order they were rendered in |
| `comp.py` | Labels, captions and phone overlays, and the cut into the 2-minute video |

## Rebuild

This takes more than an hour on a CPU. Paths point to `/tmp/fallguard-scenes`.

1. Install `mitsuba`, `pyoidn`, `trimesh`, `numpy`, `scipy` and `pillow` with pip, plus ffmpeg.
2. Clone into `/tmp/fallguard-scenes`: `makehumancommunity/makehuman`, `dmaugis/makehuman-py3-assets` and `ffunch/vrm-avatar-maker` (all on GitHub). Export `scooter.sculta` to `/tmp/fallguard-scenes/sc/s.glb` with Sculta.
3. `python3 pitch/video/make_video.py /tmp/fallguard-scenes/new.mp4` builds the rest of the video.
4. `sh pitch/video/realistic/render.sh`, then `python3 pitch/video/realistic/comp.py final out.mp4 10`.
5. Add the narration from `pitch/video/make_voiceover.py` with ffmpeg.

The scripts were run from a working folder and copied here with only the paths changed, and one step removed that swapped a slide now built by `make_video.py`. The copies compile but have not been re-rendered from this folder.
