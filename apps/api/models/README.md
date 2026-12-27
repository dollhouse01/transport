# Face models

Used by `src/identity/face.ts`. All of them run on our own server, and their licences allow commercial use.

| File | What it does | Made by | Licence |
|---|---|---|---|
| `face_detector.onnx` | Finds faces | Google, MediaPipe BlazeFace (short range) | Apache 2.0 |
| `face_landmarks.onnx` | 478 points of a face, for the head's position | Google, MediaPipe Face Mesh V2 | Apache 2.0 |
| `face_blendshapes.onnx` | Expression: eyes shut, smile | Google, MediaPipe Blendshape V2 | Apache 2.0 |
| `face_identity.onnx` | Compares two faces | SFace, from OpenCV Zoo (`face_recognition_sface_2021dec.onnx`, unchanged) | Apache 2.0 |
| `face_real_near.onnx`, `face_real_wide.onnx` | Signs of a printed photo or a screen | MiniVision, Silent-Face-Anti-Spoofing | Apache 2.0 |

The first three were converted with tf2onnx from Google's `face_landmarker.task` (float16, version 1). The last two were
exported with PyTorch from `2.7_80x80_MiniFASNetV2.pth` and `4_0_0_80x80_MiniFASNetV1SE.pth`, with a softmax added.
Nothing was trained by us.

A licence for the model says nothing about the photos it was trained on. Large public face collections of that time
were gathered from the internet, so ask a lawyer before relying on it in a dispute.

## What was measured, and what was not

On 260 public photos (Open Images) and a few public domain and sample portraits, in December 2026:

- A face was found in every photo with one big, uncovered face looking roughly at the camera, except two where it filled
  the whole photo. Those are now looked at again from further away.
- Of 25,425 pairs of different people, 0.6% scored above 0.36 (taken as the same person) and 0.4% above 0.4 (the limit
  for the photo on an ID).
- One in four ordinary photos looked like a print or a screen to those two models. Many were edited or black and white,
  so phone photos should do better, but it is why that sign only ever sends a case to an admin.

Not measured: photos from our own app, real attacks with prints, screens and masks, and whether the models work equally
well for darker skin and in poor light. Many face models are worse there. Before the check is made compulsory, try it
with people from the places we serve, then look at `liveness_checks.measured` and set `LIMITS` in
`src/identity/own.provider.ts` again.
