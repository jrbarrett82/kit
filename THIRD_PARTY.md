# Third-party components

Kit's own code is MIT (see `LICENSE`). None of the components below are in this repository;
the Docker build downloads them. If you distribute a built image, you are redistributing them
and must follow their licenses, including Ghostscript's AGPL.

## Browser libraries (pinned in `deps/package.json`)

| Package | Version | License |
|---|---|---|
| pdf-lib | 1.17.1 | MIT |
| pdfjs-dist | 4.10.38 | Apache-2.0 |
| fflate | 0.8.2 | MIT |
| js-yaml | 4.1.0 | MIT |
| qrcode-generator | 1.4.4 | MIT |
| cronstrue | 2.50.0 | MIT |
| bcryptjs | 2.4.3 | MIT |
| marked | 15.0.6 | MIT |
| diff | 7.0.0 | BSD-3-Clause |
| exifr | 7.1.3 | MIT |
| @fontsource/dancing-script | 5.1.0 | OFL-1.1 |
| @huggingface/transformers | 4.3.2 | Apache-2.0 |
| onnxruntime-web (via transformers) | resolved by npm | MIT |
| @noble/hashes | 2.4.0 | MIT |
| ua-parser-js | 1.0.41 | MIT |
| sql-formatter | 15.9.0 | MIT |

## Data and models

- **MAC vendor list:** Wireshark's `manuf` file, downloaded at build time.
- **BRIA RMBG-1.4** (background remover): **non-commercial use only**. Downloaded only when you
  build with `WITH_BG_MODEL=1`. Read its license at https://huggingface.co/briaai/RMBG-1.4

## Server programs (Debian packages in the image)

Ghostscript (AGPL), qpdf, OCRmyPDF and Tesseract, each under its own license. Python packages
are listed in `requirements.txt`.
