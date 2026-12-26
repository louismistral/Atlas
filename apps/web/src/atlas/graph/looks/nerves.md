# The model behind Nerves

`nerves.bin` is a reduced copy of an anatomical model: the cortex, cerebellum, brainstem, spinal cord and
803 nerve strands of one adult, at true proportions.

- **Source:** [Z-Anatomy](https://github.com/Z-Anatomy/Models-of-human-anatomy), itself built on
  [BodyParts3D](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html).
- **License of `nerves.bin`:** [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), like its source. It
  covers this file only, not the code around it.
- **Credits:** Z-Anatomy, CC BY-SA 4.0. BodyParts3D, © The Database Center for Life Science, licensed under CC
  Attribution 4.0 International.
- **Changes:** parts merged and simplified in Blender, the cortex smoothed, light in the folds computed ahead, nerves
  turned into center lines, coordinates rounded.

`readModel` in `nerves.ts` describes the format.
