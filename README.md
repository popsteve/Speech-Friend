# Speech Friend - 演讲分析器

Speech analyzer with real-time CPM tracking.

## Development

```bash
npm install
npm run dev
```

## iOS Support (Vosk Browser)

This application supports running on iOS via `vosk-browser`. To enable this feature, you must provide the Vosk model file manually, as it is too large to include in the repository.

1.  Download the **Small Chinese Model** (`vosk-model-small-cn-0.22`) from [Alpha Cephei](https://alphacephei.com/vosk/models).
    - Direct link: [vosk-model-small-cn-0.22.zip](https://alphacephei.com/vosk/models/vosk-model-small-cn-0.22.zip)
2.  Extract the zip file.
3.  Repackage the extracted folder as a `.tar.gz` file named `vosk-model-small-cn-0.22.tar.gz`.
    - On Linux/macOS:
      ```bash
      tar -czvf vosk-model-small-cn-0.22.tar.gz vosk-model-small-cn-0.22
      ```
4.  Create a directory `public/models` if it doesn't exist.
5.  Place the `vosk-model-small-cn-0.22.tar.gz` file inside `public/models/`.

The application will automatically detect if it's running in a browser environment (like iOS Safari) where the Web Speech API is unavailable, and attempt to load this model.
