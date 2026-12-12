"""
app.py - 테스트 모드 주사위 컨트롤 패널.
serve.py가 실행하며, --site 로 사이트 주소를 받음.

- 색: 빨주노초파보 6개 중 기준 색 선택 (직접 바꾸기 전까지 유지)
- 승리 / 패배 / 리컬러: 다음 굴림 1회에만 적용. 굴리고 나면 곧바로 "무작위"로 돌아감
    승리   = 기준 색 0개 또는 3개
    패배   = 기준 색 1개 또는 4개
    리컬러 = 기준 색 정확히 2개
  나머지 주사위는 기준 색을 뺀 5색 중 무작위. 0/3, 1/4 중 어느 쪽이 나올지는
  실제 주사위 확률(1/6 이항분포) 비율대로 정해짐.
- 이 창이 열려 있는 동안 사이트에는 "테스트 모드" 표시가 항상 뜸.
"""
import argparse
import json
import os
import queue
import threading
import tkinter as tk
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ICON_PATH = os.path.join(HERE, "..", "recovered", "favicon-32x32.png")  # 깃털 대신 사이트 아이콘

BG = "#1e1e1e"
FG = "#f0f0f0"
# (서버 색 이름, 화면 색, 한글 이름)
COLORS = [
    ("red", "#e53935", "빨"),
    ("darkorange", "#ff8c00", "주"),
    ("gold", "#ffd700", "노"),
    ("green", "#2e9e44", "초"),
    ("blue", "#1e63d6", "파"),
    ("purple", "#8e3fbf", "보"),
]
MODE_TEXT = {"random": "무작위", "win": "승리", "lose": "패배", "recolor": "리컬러"}
MODE_COLOR = {"random": "#9e9e9e", "win": "#4caf50", "lose": "#e53935", "recolor": "#29b6f6"}


class Panel:
    def __init__(self, root, site):
        self.root = root
        # Windows에서 localhost가 IPv6(::1)로 먼저 가면 127.0.0.1에만 열린 서버에 못 붙을 수 있어 IPv4로 고정
        self.site = site.rstrip("/").replace("://localhost", "://127.0.0.1")
        self.base = None
        self.mode = "random"
        self.replies = queue.Queue()  # 통신 스레드 -> 창(메인 스레드)로 결과 전달

        app = tk.Frame(root, bg=BG, padx=24, pady=20)
        app.pack(fill="both", expand=True)

        tk.Label(app, text="주사위 컨트롤 패널", bg=BG, fg=FG,
                 font=("Malgun Gothic", 16, "bold")).pack(anchor="w")
        tk.Label(app, text="이 창이 열려 있는 동안 상대의 색을 설정하고 결과를 정하면,\n"
                           "다음 굴림이 조작한 결과로 교체됩니다.",
                 bg=BG, fg="#ffb74d", justify="left", font=("Malgun Gothic", 10)).pack(anchor="w", pady=(2, 18))

        # ----- 색 -----
        tk.Label(app, text="색", bg=BG, fg=FG, font=("Malgun Gothic", 13, "bold")).pack(anchor="w")
        row = tk.Frame(app, bg=BG)
        row.pack(anchor="w", pady=(6, 22))
        self.color_btns = {}
        for name, hexc, ko in COLORS:
            holder = tk.Frame(row, bg=BG, highlightthickness=3, highlightbackground=BG)
            holder.pack(side="left", padx=4)
            tk.Button(holder, text=ko, width=3, height=1, bg=hexc, fg="white",
                      activebackground=hexc, relief="flat", font=("Malgun Gothic", 11, "bold"),
                      command=lambda n=name: self.set_base(n)).pack()
            self.color_btns[name] = holder

        # ----- 다음 굴림 -----
        tk.Label(app, text="다음 굴림", bg=BG, fg=FG, font=("Malgun Gothic", 13, "bold")).pack(anchor="w")
        row2 = tk.Frame(app, bg=BG)
        row2.pack(anchor="w", pady=(6, 0))
        for mode in ("win", "lose", "recolor"):
            tk.Button(row2, text=MODE_TEXT[mode], width=7, bg="#333", fg=FG, activebackground="#555",
                      activeforeground=FG, relief="flat", font=("Malgun Gothic", 11, "bold"),
                      command=lambda m=mode: self.set_mode(m)).pack(side="left", padx=(0, 2))
        self.mode_lbl = tk.Label(row2, text="무작위", width=8, bg=BG, fg=MODE_COLOR["random"],
                                 font=("Malgun Gothic", 13, "bold"))
        self.mode_lbl.pack(side="left", padx=(16, 0))

        self.status = tk.Label(app, text="사이트 연결 중...", bg=BG, fg="#9e9e9e", font=("Malgun Gothic", 9))
        self.status.pack(side="bottom", anchor="w")

        root.protocol("WM_DELETE_WINDOW", self.close)
        self.tick()
        self.drain()

    # ----- 서버 통신 (창이 멈추지 않도록 별도 스레드) -----
    def post(self, cmd, data, on_done=None):
        def work():
            try:
                req = urllib.request.Request(self.site + "/__program/" + cmd,
                                             data=json.dumps(data).encode("utf-8"),
                                             headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(req, timeout=2) as r:
                    st = json.loads(r.read() or b"{}")
                ok = True
            except urllib.error.HTTPError as e:
                # 서버는 켜져 있는데 이 기능을 모름 = 예전 serve.py가 아직 실행 중
                st, ok = None, ("old" if e.code in (404, 501) else False)
            except Exception:
                st, ok = None, False
            self.replies.put((st, ok, on_done))
        threading.Thread(target=work, daemon=True).start()

    def drain(self):
        # 통신 결과는 창 스레드에서만 화면에 반영 (tkinter는 다른 스레드에서 건드리면 불안정)
        try:
            while True:
                self.on_reply(*self.replies.get_nowait())
        except queue.Empty:
            pass
        self.root.after(50, self.drain)

    def on_reply(self, st, ok, on_done):
        if ok == "old":
            text = "예전 serve.py가 실행 중입니다: serve.py 창에서 Ctrl+C로 끄고 다시 실행하세요"
        elif ok:
            text = "사이트 연결됨: " + self.site + "  (현재 동작중)"
        else:
            text = "사이트에 연결할 수 없음: serve.py가 켜져 있는지 확인하세요 (" + self.site + ")"
        self.status.config(text=text, fg="#9e9e9e" if ok is True else "#ff7043")
        if ok is True and st and on_done:
            on_done(st)

    def apply(self, st):
        self.base = st.get("base")
        self.mode = st.get("mode", "random")
        for name, holder in self.color_btns.items():
            holder.config(highlightbackground="#ffffff" if name == self.base else BG)
        self.mode_lbl.config(text=MODE_TEXT.get(self.mode, "무작위"), fg=MODE_COLOR.get(self.mode, "#9e9e9e"))

    def tick(self):
        # 1초마다 연결 신호 + 상태 갱신 (사이트에서 굴리면 무작위로 돌아온 것이 여기서 반영됨)
        self.post("heartbeat", {}, self.apply)
        self.root.after(1000, self.tick)

    def set_base(self, name):
        self.post("set", {"base": name}, self.apply)

    def set_mode(self, mode):
        self.post("set", {"mode": mode}, self.apply)

    def close(self):
        try:
            req = urllib.request.Request(self.site + "/__program/disconnect", data=b"{}", method="POST")
            urllib.request.urlopen(req, timeout=1).close()
        except Exception:
            pass
        self.root.destroy()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", default="http://localhost:8000")
    args = parser.parse_args()

    root = tk.Tk()
    root.title("주사위 컨트롤 패널")
    root.geometry("560x340")
    root.configure(bg=BG)

    try:
        root.iconphoto(True, tk.PhotoImage(file=ICON_PATH))
    except Exception:
        pass  # 아이콘 파일이 없으면 기본(깃털) 아이콘 그대로

    root.site_url = args.site
    Panel(root, args.site)
    root.lift()
    root.attributes("-topmost", True)               # 처음 열릴 때 브라우저 앞으로
    root.after(300, lambda: root.attributes("-topmost", False))
    root.focus_force()
    root.mainloop()


if __name__ == "__main__":
    main()
