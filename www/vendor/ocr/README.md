On-device OCR for "Find text on this sheet" (Retro India Maps 1.3.2).

* `ort.wasm.min.js`, `ort-wasm-simd-threaded.mjs`, `ort-wasm-simd-threaded.wasm`: ONNX Runtime Web 1.31.1 (MIT, `LICENSE-onnxruntime`).
* `esearch-ocr.js`: eSearch-OCR 8.5.2 UMD build (Apache-2.0, `LICENSE-esearch-ocr`).
* `models/det.onnx`, `models/rec.onnx`, `models/keys.txt`: PaddleOCR PP-OCRv3 text detection and recognition models converted to ONNX (as distributed by RapidOCR), Apache-2.0 (`LICENSE-paddleocr-models`).

Nothing here contacts the network; the models run inside the app's web view.
