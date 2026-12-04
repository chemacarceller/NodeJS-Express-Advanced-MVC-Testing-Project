# Por si se decide montar un FAST API en el Spark ... ToDo

import os
import inspect
import tempfile
import torch
import pandas as pd
import whisperx
from pyannote.audio import Pipeline
from fastapi import FastAPI, UploadFile, File, HTTPException

app = FastAPI()

DEVICE = "cuda"
MODEL_NAME = "large-v3-turbo"  # El Spark lo mueve sin esfuerzo
COMPUTE_TYPE = "float16"
LANGUAGE = "es"
HF_TOKEN = os.environ.get("HF_TOKEN")

# 1. Cargar los modelos UNA SOLA VEZ al arrancar el servidor
print("Cargando modelos en NVIDIA Spark...")
whisper_model = whisperx.load_model(
    MODEL_NAME, DEVICE, compute_type=COMPUTE_TYPE, language=LANGUAGE, vad_method="silero"
)
align_model, align_metadata = whisperx.load_align_model(language_code=LANGUAGE, device=DEVICE)

sig = inspect.signature(Pipeline.from_pretrained)
auth_param = "token" if "token" in sig.parameters else "use_auth_token"
diarize_model = Pipeline.from_pretrained("pyannote/speaker-diarization-3.1", **{auth_param: HF_TOKEN})
diarize_model.to(torch.device(DEVICE))
print("Modelos listos.")


@app.post("/transcribe")
async def transcribe_audio(file: UploadFile = File(...)):
    # Guardar archivo temporalmente
    suffix = os.path.splitext(file.filename)[1] or ".wav"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(await file.read())
        tmp_path = tmp.name

    try:
        audio = whisperx.load_audio(tmp_path)
        result = whisper_model.transcribe(audio, batch_size=16, language=LANGUAGE)

        result = whisperx.align(
            result["segments"], align_model, align_metadata, audio, DEVICE, return_char_alignments=False
        )

        waveform = torch.from_numpy(audio).unsqueeze(0)
        diarize_output = diarize_model({"waveform": waveform, "sample_rate": 16000})
        annotation = getattr(diarize_output, "speaker_diarization", diarize_output)

        records = [
            {"start": seg.start, "end": seg.end, "speaker": spk}
            for seg, _, spk in annotation.itertracks(yield_label=True)
        ]
        diarize_df = pd.DataFrame(records)

        if not diarize_df.empty:
            result = whisperx.assign_word_speakers(diarize_df, result)

        return result

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

# Se arrancaria en el SPARK con
# HF_TOKEN="tu_token" uvicorn server:app --host 0.0.0.0 --port 8000

# import fs from 'fs';

# async function transcribeRemote(audioFilePath) {
#   const formData = new FormData();
#   const fileBlob = new Blob([fs.readFileSync(audioFilePath)]);
#   formData.append('file', fileBlob, 'audio.m4a');

#   const response = await fetch('http://IP_DEL_NVIDIA_SPARK:8000/transcribe', {
#     method: 'POST',
#     body: formData,
#   });

#   if (!response.ok) {
#     throw new Error(`Error en Spark: ${await response.text()}`);
#   }

#   return await response.json(); // Devuelve exactamente el mismo JSON que antes
# }