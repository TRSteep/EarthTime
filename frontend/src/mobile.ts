import "./mobile.css";

const mobile = matchMedia("(max-width: 760px), (pointer: coarse)").matches;
if (mobile) {
  if (location.hostname === "app.earthtime.local") {
    document.querySelector(".version")!.textContent = "Android 1.2.3";
    document.title = "EarthTime Android 1.2.3";
  }
  document.documentElement.classList.add("phone");
  const nav = document.createElement("nav");
  nav.className = "phone-nav";
  nav.setAttribute("aria-label", "Разделы приложения");
  nav.innerHTML = `<button data-panel="globe" aria-pressed="true">Земля</button><button data-panel="cities" aria-pressed="false">Города</button><button data-panel="settings" aria-pressed="false">Настройки</button>`;
  document.body.append(nav);
  const show = (panel: string) => {
    document.documentElement.dataset.panel = panel;
    for (const button of nav.querySelectorAll("button"))
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.panel === panel),
      );
    if (panel !== "cities") (document.activeElement as HTMLElement)?.blur();
    window.dispatchEvent(new Event("resize"));
  };
  const native = (
    window as Window & {
      EarthTimeAndroid?: {
        keepAwake(value: boolean): void;
        fullscreen(value: boolean): void;
      };
    }
  ).EarthTimeAndroid;
  const awake = document.getElementById("keep-awake") as HTMLInputElement;
  try {
    awake.checked = localStorage.getItem("earthtime.awake") !== "false";
  } catch {}
  awake.addEventListener("change", () => {
    native?.keepAwake(awake.checked);
    try {
      localStorage.setItem("earthtime.awake", String(awake.checked));
    } catch {}
  });
  native?.keepAwake(awake.checked);
  const fullscreen = document.getElementById("fullscreen-tool")!;
  const setFullscreen = (value: boolean) => {
    document.documentElement.classList.toggle("immersive", value);
    fullscreen.setAttribute("aria-pressed", String(value));
    native?.fullscreen(value);
    window.dispatchEvent(new Event("resize"));
  };
  fullscreen.addEventListener("click", () =>
    setFullscreen(!document.documentElement.classList.contains("immersive")),
  );
  document.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length > 1) event.preventDefault();
    },
    { passive: false },
  );
  show("globe");
  nav.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest("button");
    if (button?.dataset.panel) show(button.dataset.panel);
  });
  document.getElementById("city-list")?.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest(".city-row")) show("globe");
  });
  (window as Window & { earthTimeBack?: () => boolean }).earthTimeBack = () => {
    if (document.documentElement.classList.contains("immersive")) {
      setFullscreen(false);
      return true;
    }
    if (document.documentElement.dataset.panel === "globe") return false;
    show("globe");
    return true;
  };
}
