## Track a selected subject

Run this in the project to isolate a specific person or object. It downloads SAM 2.1 Tiny on first use (about 83 MB), processes the frames locally and prints a mask file path and CSS. Add the three printed properties to the video clip's style, preserving the rest. Leave the file in `cutouts/` with the project. Check several frames with `openfilm film look`.

```sh
openfilm film track assets/game.mp4 --from 2 --to 5 --fps 24 --keys '[{"frame":0,"points":[[0.3,0.4,1],[0.7,0.4,0]]},{"frame":36,"box":[0.4,0.1,0.7,0.9]}]'
```

Use the clip's source in/out seconds, with the out point excluded. Frame 0 starts at the in point. Coordinates are fractions of the uncropped picture, measured from its top left. A point is `[x,y,1]` to keep or `[x,y,0]` to exclude. A box is `[left,top,right,bottom]`. The first selection tracks both ways. To correct drift, run again with all prior selections and a new positive point or box on the correction frame. Use the new CSS. Playback and export read the saved masks without loading the model.
