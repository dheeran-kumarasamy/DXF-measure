import { useEffect, useState } from "react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export default function AddToHomeScreenBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
      setVisible(true);
    };

    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  if (!visible || !deferredPrompt) return null;

  return (
    <div className="panel flex flex-wrap items-center justify-between gap-3 border-[#A8AE8A]/50 bg-[rgba(168,174,138,0.12)] px-4 py-3 text-sm font-medium text-[#1e293b]">
      <span>Add TN Price Tracker to your home screen for faster access.</span>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          className="posh-btn-olive !min-h-[34px] !px-3.5 text-xs"
          onClick={async () => {
            await deferredPrompt.prompt();
            await deferredPrompt.userChoice;
            setVisible(false);
          }}
        >
          Add
        </button>
        <button
          type="button"
          className="posh-btn-ghost !min-h-[34px] !px-3.5 text-xs"
          onClick={() => setVisible(false)}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
