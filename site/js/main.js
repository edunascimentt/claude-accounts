// Entry point: starts each small module. Each one is independent and does nothing if its markup is missing.
import { initSky } from "./sky.js";
import { initI18n } from "./i18n.js";
import { initVersion } from "./version.js";
import { initMenu } from "./menu.js";
import { initTabs } from "./tabs.js";
import { initCopy } from "./copy.js";
import { initPicker } from "./picker.js";
import { initReveal } from "./reveal.js";
import { initHeroCommand } from "./hero-command.js";

initSky(document.getElementById("sky"));
initHeroCommand();
initMenu();
initTabs();
initCopy();
initPicker();
initReveal();
// i18n goes before version so the version line is built in the right language
initI18n();
initVersion();
