"""Offline integration check. Run directly with paths to MediaMTX and FFmpeg."""
import argparse
import base64
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

ML = Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_for(check, message, timeout=60):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if check():
                return
        except OSError:
            pass
        time.sleep(0.25)
    raise RuntimeError(message)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mediamtx")
    parser.add_argument("ffmpeg")
    args = parser.parse_args()
    detection, snapshot = threading.Event(), threading.Event()
    severity = threading.Event()
    observed = {}

    class Sink(BaseHTTPRequestHandler):
        def do_POST(self):
            packet = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if self.path == "/api/detections" and packet.get("source") == "dji":
                if packet.get('fireDetected') and packet.get('fireSeverity') in ('Minor', 'Moderate', 'Severe'):
                    observed.update(packet)
                    severity.set()
                detection.set()
            if self.path == "/api/snapshots" and packet.get("trigger") == "manual":
                assert packet["assessment"]["source"] == "dji"
                assert base64.b64decode(packet["imageBase64"]).startswith(b"\xff\xd8")
                snapshot.set()
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args):
            pass

    with tempfile.TemporaryDirectory() as temp, ExitStack() as cleanup:
        def launch(command, name, **kwargs):
            log = cleanup.enter_context(open(Path(temp) / (name + ".log"), "w+"))
            child = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, **kwargs)
            def stop():
                child.terminate()
                child.wait(10)
            cleanup.callback(stop)
            return child

        sink = ThreadingHTTPServer(("127.0.0.1", 0), Sink)
        cleanup.callback(sink.server_close)
        threading.Thread(target=sink.serve_forever, daemon=True).start()
        cleanup.callback(sink.shutdown)
        rtmp, rtsp, preview, control = [free_port() for _ in range(4)]
        config = Path(temp) / "mediamtx.yml"
        config.write_text(f"rtmpAddress: 127.0.0.1:{rtmp}\nrtspAddress: 127.0.0.1:{rtsp}\n"
                          f"api: true\napiAddress: 127.0.0.1:{control}\n"
                          "rtspTransports: [tcp]\nhls: false\nsrt: false\nwebrtc: false\n"
                          "paths:\n  live/phantom4: {}\n")
        launch([args.mediamtx, str(config)], "receiver")
        def publish():
            return launch([args.ffmpeg, "-nostdin", "-loglevel", "error", "-re", "-stream_loop", "-1",
                           "-i", str(ML / "test_video/severe.mp4"), "-an", "-c:v", "libx264",
                           "-preset", "ultrafast", "-tune", "zerolatency", "-g", "20", "-f", "flv",
                           f"rtmp://127.0.0.1:{rtmp}/live/phantom4"], "publisher" + str(time.monotonic_ns()))

        def request(port, path, method="GET"):
            req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method=method)
            with urllib.request.urlopen(req, timeout=2) as response:
                return json.load(response)

        wait_for(lambda: request(control, "/v3/paths/list") is not None, "Receiver unavailable")
        publisher = publish()
        proc = launch([sys.executable, "-B", "detect.py"], "detector", cwd=ML, env={
            **os.environ, "VIDEO_SOURCE": "dji", "DJI_STREAM_URL": f"rtsp://127.0.0.1:{rtsp}/live/phantom4",
            "STREAM_PORT": str(preview), "PORT": str(sink.server_port), "DETECT_WATCH_PARENT": "0",
        })
        try:
            if not detection.wait(90):
                raise RuntimeError(f"No assessment, detector exit code {proc.poll()}")
            wait_for(lambda: request(preview, "/feed")["fresh"], "Preview unavailable")
            if not severity.wait(75):
                raise RuntimeError('No confirmed fire severity on the severe clip')
            request(preview, "/pause", "POST")
            wait_for(lambda: request(preview, "/feed")["paused"], "Pause failed")
            request(preview, "/resume", "POST")
            request(preview, "/capture", "POST")
            if not snapshot.wait(20):
                raise RuntimeError("Manual snapshot missing")
            publisher.terminate()
            publisher.wait(10)
            wait_for(lambda: not request(preview, "/feed")["fresh"], "Stale video shown as fresh")
            publish()
            detection.clear()
            wait_for(lambda: request(preview, "/feed")["fresh"] and detection.is_set(), "Reconnect failed")
            print("PASS: RTMP to RTSP to Drony, assessment, preview, pause/resume, snapshot, loss and recovery.")
            print("Confirmed fire:", observed.get("fireSeverity"), "threat", observed.get("threatScore"))
        except Exception:
            for logfile in Path(temp).glob("*.log"):
                print(logfile.name, logfile.read_text(errors="replace")[-2400:], file=sys.stderr)
            raise


if __name__ == "__main__":
    main()
