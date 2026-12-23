import { useEffect, useRef, useState } from "react";
import { Button, Modal } from "antd";
import { authService } from "../../services/authService";
import { getSessionKey, getIdleDeadline, updateDeadline } from "../../services/session";

export default function SessionNotice({ logout }) {
  const [seconds, setSeconds] = useState(null);
  const [error, setError] = useState("");
  const resume = useRef(null);
  useEffect(() => {
    const key = getSessionKey();
    if (!key || !getIdleDeadline()) return;
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("seminar-idle") : null;
    let stopped = false,
      sending = false,
      last = 0,
      queued,
      tickTimer;
    const active = () => !stopped && key === getSessionKey();
    function end(reason) {
      if (!active()) return;
      stopped = true;
      Modal.destroyAll();
      window.dispatchEvent(new CustomEvent("auth:unauthorized", { detail: { reason } }));
    }
    function tick() {
      if (!active()) return;
      clearTimeout(tickTimer);
      const ms = getIdleDeadline() - Date.now();
      if (ms <= 0) {
        end("idle");
        return;
      }
      setSeconds(ms <= 30000 ? Math.ceil(ms / 1000) : null);
      tickTimer = setTimeout(tick, ms > 30000 ? ms - 30000 : Math.min(ms, 1000));
    }
    async function send() {
      clearTimeout(queued);
      if (!active() || sending) return;
      if (Date.now() >= getIdleDeadline()) return tick();
      sending = true;
      last = Date.now();
      try {
        const data = await authService.activity();
        if (active() && data.sessionId === key && updateDeadline(data)) {
          setError("");
          channel?.postMessage({ key, data, receivedAt: Date.now() });
        }
      } catch {
        if (active()) setError("Chưa thể gia hạn. Kiểm tra mạng và thử lại trước khi hết phiên.");
      } finally {
        sending = false;
      }
    }
    function interact(event) {
      if (!active() || !event.isTrusted || event.target?.closest?.(".idle-notice")) return;
      const now = Date.now();
      if (now >= getIdleDeadline()) return tick();
      clearTimeout(queued);
      if (now - last >= 5000 || getIdleDeadline() - now <= 30000) void send();
      else queued = setTimeout(send, Math.min(600, 5000 - (now - last)));
    }
    const events = ["keydown", "pointerdown", "input", "wheel", "touchstart"];
    const sync = ({ data }) => {
      if (active() && data.key === key) {
        if (data.logout) end("logout");
        else updateDeadline(data.data, data.receivedAt);
      }
    };
    const broadcastLogout = () => channel?.postMessage({ key, logout: true });
    channel?.addEventListener("message", sync);
    window.addEventListener("auth:logout", broadcastLogout);
    events.forEach((e) => window.addEventListener(e, interact, true));
    const checks = ["auth:deadline", "pageshow", "online", "focus"];
    checks.forEach((e) => window.addEventListener(e, tick));
    document.addEventListener("visibilitychange", tick);
    resume.current = send;
    tick();
    return () => {
      stopped = true;
      clearTimeout(tickTimer);
      clearTimeout(queued);
      channel?.close();
      events.forEach((e) => window.removeEventListener(e, interact, true));
      checks.forEach((e) => window.removeEventListener(e, tick));
      window.removeEventListener("auth:logout", broadcastLogout);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  if (seconds === null) return null;
  return (
    <Modal
      open
      rootClassName="idle-notice"
      zIndex={4000}
      closable={false}
      keyboard={false}
      maskClosable={false}
      title="Phiên làm việc sắp hết hạn"
      footer={[
        <Button key="out" onClick={logout}>
          Đăng xuất
        </Button>,
        <Button key="back" type="primary" onClick={() => resume.current?.()}>
          Tiếp tục làm việc
        </Button>,
      ]}
    >
      <p>
        Còn <strong aria-live="off">{seconds} giây</strong>. Dữ liệu chưa lưu sẽ mất khi hết phiên.
      </p>
      <p>Chọn tiếp tục để quay lại và lưu nháp. Hệ thống không tự lưu hoặc nộp hồ sơ.</p>
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}
