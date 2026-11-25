"""设计台：在电脑上把 QML 界面截成一张 PNG（compare_design 用，不进工程）。

    python qml_shot.py <Main.qml> <输出.png> <宽> <高> <屏> [状态]

离屏加载 Main.qml，调根对象的 devShow(屏, 状态)（HANDOFF.md 里约定的），等一会儿让动画走完，截根窗口存图后退出。
根对象没有 devShow 时退出码 4。
"""
import os
import sys

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_CONTROLS_STYLE", "Basic")
os.environ.setdefault("QT_QUICK_BACKEND", "software")  # 没显示器 / 没 OpenGL 也能画

from PySide6.QtCore import QMetaObject, QTimer, QUrl, Q_ARG, Qt  # noqa: E402
from PySide6.QtGui import QGuiApplication  # noqa: E402
from PySide6.QtQml import QQmlApplicationEngine  # noqa: E402
from PySide6.QtQuick import QQuickWindow  # noqa: E402


def main():
    if len(sys.argv) < 6:
        print("用法：qml_shot.py Main.qml 输出.png 宽 高 屏 [状态]", file=sys.stderr)
        os._exit(2)
    main_qml, out, w, h, screen = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
    state = sys.argv[6] if len(sys.argv) > 6 else ""
    app = QGuiApplication([sys.argv[0]])
    engine = QQmlApplicationEngine()
    qml_dir = os.path.dirname(os.path.abspath(main_qml))
    engine.addImportPath(qml_dir)
    engine.addImportPath(os.path.dirname(qml_dir))
    engine.load(QUrl.fromLocalFile(os.path.abspath(main_qml)))
    roots = engine.rootObjects()
    if not roots:
        print("DSH_LOAD_FAILED", flush=True)
        os._exit(3)
    root = roots[0]
    meta = root.metaObject()
    if meta.indexOfMethod("devShow(QVariant,QVariant)") < 0:
        print("DSH_NO_DEVSHOW", flush=True)
        os._exit(4)
    QMetaObject.invokeMethod(root, "devShow", Qt.DirectConnection, Q_ARG("QVariant", screen), Q_ARG("QVariant", state))

    def shot():
        win = root if isinstance(root, QQuickWindow) else None
        if win is None:
            wins = [x for x in QGuiApplication.topLevelWindows() if isinstance(x, QQuickWindow)]
            win = wins[0] if wins else None
        if win is None:
            print("DSH_NO_WINDOW", flush=True)
            os._exit(5)
        img = win.grabWindow()
        if img.width() != w or img.height() != h:
            # 高分屏截出来是 2 倍：缩回设计尺寸（比对也会缩，这里先缩好存小一点）
            img = img.scaled(w, h, Qt.IgnoreAspectRatio, Qt.SmoothTransformation)
        if not img.save(out):
            print("DSH_SAVE_FAILED", flush=True)
            os._exit(6)
        print("DSH_SHOT_OK %dx%d" % (img.width(), img.height()), flush=True)
        os._exit(0)

    QTimer.singleShot(1200, shot)
    app.exec()


main()
