"""Server-side PDF jobs that browsers can't do well: real compression (Ghostscript),
AES-256 encryption and decryption (qpdf), and OCR (ocrmypdf + Tesseract).

Uploads go to a per-job temp dir on /tmp (tmpfs in the container, RAM only) and the
dir is deleted as soon as the response has been sent. Passwords reach qpdf through
an @argfile, never argv, so they don't show up in the process list.
"""
from __future__ import annotations

import asyncio
import os
import shutil
import tempfile

from fastapi import HTTPException, UploadFile

from app.config import settings

_heavy = asyncio.Semaphore(2)  # gs/ocr are CPU hogs
GS_PRESETS = {"screen": "/screen", "ebook": "/ebook", "printer": "/printer", "prepress": "/prepress"}


class Job:
    def __init__(self):
        self.dir = tempfile.mkdtemp(prefix="kit-pdf-")
        self.inp = os.path.join(self.dir, "in.pdf")
        self.out = os.path.join(self.dir, "out.pdf")

    def cleanup(self):
        shutil.rmtree(self.dir, ignore_errors=True)


async def receive(upload: UploadFile) -> Job:
    job = Job()
    limit = settings().max_upload_mb * 1024 * 1024
    size = 0
    with open(job.inp, "wb") as fh:
        while chunk := await upload.read(1024 * 1024):
            size += len(chunk)
            if size > limit:
                job.cleanup()
                raise HTTPException(413, f"File is over {settings().max_upload_mb} MB")
            fh.write(chunk)
    with open(job.inp, "rb") as fh:
        if b"%PDF" not in fh.read(1024):
            job.cleanup()
            raise HTTPException(400, "That file is not a PDF")
    return job


async def _run(args: list[str], timeout: int, ok_codes=(0,)) -> str:
    async with _heavy:
        proc = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE,
                                                    stderr=asyncio.subprocess.PIPE)
        try:
            out, errb = await asyncio.wait_for(proc.communicate(), timeout)
        except asyncio.TimeoutError:
            proc.kill()
            raise HTTPException(504, f"{os.path.basename(args[0])} took longer than {timeout}s")
    if proc.returncode not in ok_codes:
        msg = (errb or out).decode("utf-8", "replace").strip().splitlines()
        raise HTTPException(422, f"{os.path.basename(args[0])} failed: {' / '.join(msg[-3:])[:400]}")
    return (errb or b"").decode("utf-8", "replace")


def _argfile(job: Job, lines: list[str]) -> str:
    path = os.path.join(job.dir, "args")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as fh:
        fh.write("\n".join(lines) + "\n")
    return "@" + path


async def compress(job: Job, preset: str) -> dict:
    if preset == "lossless":
        await _run(["qpdf", "--object-streams=generate", "--compress-streams=y", "--recompress-flate",
                    "--compression-level=9", job.inp, job.out], 300, ok_codes=(0, 3))
    else:
        await _run(["gs", "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.6", f"-dPDFSETTINGS={GS_PRESETS.get(preset, '/ebook')}",
                    "-dNOPAUSE", "-dQUIET", "-dBATCH", "-dSAFER", "-dDetectDuplicateImages=true",
                    f"-sOutputFile={job.out}", job.inp], 600)
    before, after = os.path.getsize(job.inp), os.path.getsize(job.out)
    if after >= before:  # never hand back a bigger file
        shutil.copyfile(job.inp, job.out)
        return {"before": before, "after": before, "note": "Already as small as this preset can make it; returned the original"}
    return {"before": before, "after": after}


async def protect(job: Job, user_pw: str, owner_pw: str, allow_print: bool, allow_copy: bool, allow_modify: bool):
    if not user_pw and not owner_pw:
        raise HTTPException(400, "Give an open password, an owner password, or both")
    owner_pw = owner_pw or user_pw
    lines = ["--encrypt", user_pw, owner_pw, "256",
             f"--print={'full' if allow_print else 'none'}",
             f"--extract={'y' if allow_copy else 'n'}",
             f"--modify={'all' if allow_modify else 'none'}",
             "--", job.inp, job.out]
    await _run(["qpdf", _argfile(job, lines)], 120, ok_codes=(0, 3))


async def unlock(job: Job, password: str):
    lines = [f"--password={password}", "--decrypt", job.inp, job.out]
    try:
        await _run(["qpdf", _argfile(job, lines)], 120, ok_codes=(0, 3))
    except HTTPException as exc:
        if "invalid password" in str(exc.detail).lower():
            raise HTTPException(401, "Wrong password") from exc
        raise


async def ocr(job: Job, lang: str, force: bool, deskew: bool) -> dict:
    lang = lang if lang in ("eng", "spa", "fra", "deu") else "eng"
    args = ["ocrmypdf", "-l", lang, "--jobs", "4", "--output-type", "pdf", "--optimize", "1"]
    args += ["--force-ocr"] if force else ["--skip-text"]
    if deskew:
        args.append("--deskew")
    log = await _run(args + [job.inp, job.out], 900, ok_codes=(0, 6))  # 6 = already has text
    if not os.path.exists(job.out):
        shutil.copyfile(job.inp, job.out)
        return {"note": "The PDF already has a text layer on every page; nothing to OCR. Use 'Redo OCR' to replace it."}
    return {"note": "skipped pages that already had text" if not force and "page already has text" in log.lower() else None}
