const { Plugin, PluginSettingTab, Setting, Platform, TFile, setIcon } = require("obsidian");

const DEFAULTS = { enabled: true, invert: false, showName: true };
const STORE = "deslizar-notas-historico"; // por aparelho, não sincroniza
const MAX = 50;
const EXTENSIONS = ["md", "canvas", "base"];
const DISTANCE = 0.22; // fração da largura que confirma o gesto
const FLICK = 0.3; // px/ms: um toque rápido também confirma
const METHODS = ["begin", "move", "release", "cancel", "land"];

module.exports = class DeslizarNotas extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.paths = []; // da mais antiga para a mais recente
    this.current = null; // posição no histórico (caminho)
    this.target = null; // nota que o próprio plugin está abrindo
    this.gesture = null;
    this.hooked = false;

    this.addSettingTab(new Ajustes(this.app, this));
    this.addCommand({
      id: "anterior",
      name: "Nota vista antes",
      icon: "lucide-arrow-left",
      checkCallback: (checking) => this.command(-1, checking),
    });
    this.addCommand({
      id: "proxima",
      name: "Nota vista depois",
      icon: "lucide-arrow-right",
      checkCallback: (checking) => this.command(1, checking),
    });

    this.app.workspace.onLayoutReady(() => {
      this.loadHistory();
      this.registerEvent(this.app.workspace.on("file-open", (file) => this.visit(file)));
      this.registerEvent(
        this.app.vault.on("rename", (file, oldPath) => this.rename(file, oldPath))
      );
      this.hook();
    });
  }

  onunload() {
    this.finish();
    this.unhook();
  }

  // ---------- histórico ----------

  loadHistory() {
    const saved = this.app.loadLocalStorage(STORE);
    if (saved && Array.isArray(saved.paths)) {
      this.paths = saved.paths.filter((p) => typeof p === "string");
      this.current = this.paths.includes(saved.current) ? saved.current : null;
    } else {
      this.paths = this.app.workspace
        .getLastOpenFiles()
        .filter((p) => EXTENSIONS.includes(p.split(".").pop()))
        .reverse();
    }
    this.visit(this.app.workspace.getActiveFile());
  }

  saveHistory() {
    this.app.saveLocalStorage(STORE, { paths: this.paths, current: this.current });
  }

  moveToEnd(path) {
    this.paths = this.paths.filter((p) => p !== path);
    this.paths.push(path);
  }

  visit(file) {
    if (!(file instanceof TFile) || !EXTENSIONS.includes(file.extension)) return;
    if (file.path === this.current) return;
    if (file.path === this.target) {
      // Chegou pelo gesto: muda a posição, não a ordem.
      this.current = file.path;
    } else {
      // Abriu de outro jeito: a nota de onde saiu e a nova viram as mais recentes.
      if (this.current && this.paths.includes(this.current)) this.moveToEnd(this.current);
      this.moveToEnd(file.path);
      this.paths = this.paths.slice(-MAX);
      this.current = file.path;
    }
    this.saveHistory();
  }

  rename(file, oldPath) {
    if (!(file instanceof TFile) || !this.paths.includes(oldPath)) return;
    this.paths = this.paths
      .filter((p) => p !== file.path)
      .map((p) => (p === oldPath ? file.path : p));
    if (this.current === oldPath) this.current = file.path;
    this.saveHistory();
  }

  // step -1: mais antiga; 1: mais recente. Pula o que foi apagado.
  neighbor(step) {
    const active = this.app.workspace.getActiveFile();
    const at = this.paths.indexOf(this.current);
    // Numa aba vazia (ou num PDF), "antes" é a própria nota de onde se saiu.
    const away = !active || active.path !== this.current;
    let i = at < 0 ? this.paths.length : at;
    if (!(away && at >= 0 && step < 0)) i += step;
    for (; i >= 0 && i < this.paths.length; i += step) {
      const file = this.app.vault.getAbstractFileByPath(this.paths[i]);
      if (file instanceof TFile && file.path !== active?.path) return file;
    }
    return null;
  }

  command(step, checking) {
    const file = this.neighbor(step);
    if (!file) return false;
    if (!checking) this.open(file);
    return true;
  }

  findLeaf(file) {
    const recent = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    let found = null;
    this.app.workspace.iterateRootLeaves((leaf) => {
      if (leaf.getViewState().state?.file !== file.path) return;
      if (!found || leaf === recent) found = leaf;
    });
    return found;
  }

  // Posição de leitura guardada no histórico da aba, para não voltar ao topo.
  savedState(leaf, path) {
    const h = leaf.history;
    const entries = [...(h?.forwardHistory ?? []), ...(h?.backHistory ?? [])].reverse();
    const entry = entries.find((e) => e?.state?.state?.file === path);
    if (!entry) return {};
    const { mode, source } = entry.state.state;
    const state = mode ? { mode, source } : undefined;
    return { state, eState: entry.eState };
  }

  async open(file) {
    const { workspace } = this.app;
    this.target = file.path;
    try {
      const open = this.findLeaf(file);
      if (open) {
        workspace.setActiveLeaf(open, { focus: false });
        await workspace.revealLeaf(open);
      } else {
        const leaf = workspace.getLeaf(false);
        await leaf.openFile(file, { active: true, ...this.savedState(leaf, file.path) });
      }
      this.visit(workspace.getActiveFile());
    } finally {
      if (this.target === file.path) this.target = null;
    }
  }

  // ---------- gesto ----------

  hook() {
    const swipe = this.app.mobileNavbar?.tabSwipe;
    if (!swipe || METHODS.some((m) => typeof swipe[m] !== "function")) return;
    this.swipe = swipe;
    this.original = {};
    this.replaced = {};
    const wrap = (name, mine) => {
      const own = Object.prototype.hasOwnProperty.call(swipe, name);
      const original = swipe[name];
      this.original[name] = own ? original : null;
      this.replaced[name] = swipe[name] = (...args) => mine(() => original.apply(swipe, args), ...args);
    };
    wrap("begin", (native) => {
      if (!this.settings.enabled) return native();
      return this.begin();
    });
    wrap("move", (native, dx) => (this.gesture ? this.move(dx) : native()));
    wrap("release", (native, dx, velocity) =>
      this.gesture ? this.release(dx, velocity) : native()
    );
    wrap("cancel", (native) => (this.gesture ? this.settleBack() : native()));
    wrap("land", (native) => {
      this.finish();
      return native();
    });
    this.hooked = true;
  }

  unhook() {
    if (!this.swipe) return;
    for (const name of METHODS) {
      if (this.swipe[name] !== this.replaced[name]) continue;
      if (this.original[name]) this.swipe[name] = this.original[name];
      else delete this.swipe[name];
    }
    this.swipe = null;
    this.hooked = false;
  }

  begin() {
    this.swipe.land(); // encerra o que estiver em andamento
    const { workspace, mobileTabSwitcher } = this.app;
    if (
      !Platform.isPhone ||
      !workspace.layoutReady ||
      mobileTabSwitcher?.isVisible ||
      !workspace.leftSplit.collapsed ||
      !workspace.rightSplit.collapsed
    )
      return false;
    const leaf = workspace.getMostRecentLeaf(workspace.rootSplit);
    const page = leaf?.containerEl;
    if (!page?.isShown()) return false;

    const parent = page.parentElement;
    parent.addClass("dn-swiping");
    page.addClass("dn-page");
    this.gesture = {
      page,
      parent,
      width: page.offsetWidth || window.innerWidth,
      older: this.neighbor(-1),
      newer: this.neighbor(1),
      label: null,
      shown: null,
      timer: null,
    };
    return true;
  }

  fileFor(dx) {
    if (!dx) return null;
    const older = dx > 0 !== this.settings.invert;
    return older ? this.gesture.older : this.gesture.newer;
  }

  confirms(dx, velocity) {
    const speed = velocity * Math.sign(dx);
    return speed > FLICK || (Math.abs(dx) > this.gesture.width * DISTANCE && speed > -FLICK);
  }

  move(dx) {
    const g = this.gesture;
    if (g.timer) return;
    const file = this.fileFor(dx);
    // Sem nota naquele sentido, a página resiste e volta.
    const x = file ? dx : Math.sign(dx) * g.width * 0.12 * (1 - 1 / (Math.abs(dx) / 80 + 1));
    g.page.setCssStyles({ transform: `translateX(${x}px)` });
    this.updateLabel(dx, file);
  }

  updateLabel(dx, file) {
    const g = this.gesture;
    if (!this.settings.showName || Math.abs(dx) < 8) {
      g.label?.remove();
      g.label = g.shown = null;
      return;
    }
    const key = `${dx > 0}:${file?.path ?? ""}`;
    if (key !== g.shown) {
      g.label?.remove();
      g.shown = key;
      g.label = document.body.createDiv("dn-label");
      const icon = createSpan("dn-label-icon");
      setIcon(icon, dx > 0 ? "lucide-arrow-left" : "lucide-arrow-right");
      const older = dx > 0 !== this.settings.invert;
      const name = createSpan({
        cls: "dn-label-name",
        text: file ? file.basename : older ? "Fim do histórico" : "Esta é a mais recente",
      });
      if (dx > 0) g.label.append(...(file ? [icon] : []), name);
      else g.label.append(name, ...(file ? [icon] : []));
    }
    g.label.toggleClass("dn-ready", !!file && this.confirms(dx, 0));
  }

  release(dx, velocity = 0) {
    const g = this.gesture;
    if (g.timer) return;
    // Num gesto muito rápido o deslocamento pode chegar zerado, só com a velocidade.
    const way = Math.sign(dx || velocity);
    const file = this.fileFor(way);
    if (!file || !this.confirms(dx || way, velocity)) return this.settleBack();
    this.settle(way * g.width, () => {
      this.open(file)
        .catch((e) => console.error("Deslizar entre notas:", e))
        .finally(() => {
          if (this.gesture === g) this.finish();
        });
    });
  }

  settleBack() {
    const g = this.gesture;
    if (g.timer) return;
    this.settle(0, () => this.finish());
  }

  settle(x, done) {
    const g = this.gesture;
    g.page.addClass("dn-settling");
    g.page.setCssStyles({ transform: `translateX(${x}px)` });
    g.timer = window.setTimeout(done, 180);
  }

  // Deixa a página como estava, em qualquer ponto do gesto.
  finish() {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    window.clearTimeout(g.timer);
    g.label?.remove();
    g.page.removeClasses(["dn-page", "dn-settling"]);
    g.page.setCssStyles({ transform: "" });
    g.parent.removeClass("dn-swiping");
  }
};

class Ajustes extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    if (Platform.isMobile && !this.plugin.hooked) {
      this.containerEl.createEl("p", {
        cls: "mod-warning",
        text: "O gesto não foi encontrado nesta versão do Obsidian. Os comandos continuam funcionando.",
      });
    }
    this.addToggle("enabled", "Deslizar entre notas", "Desligado, a barra volta a alternar entre abas.");
    this.addToggle(
      "invert",
      "Inverter o sentido",
      "Deslizar para a esquerda vai para a nota vista antes."
    );
    this.addToggle("showName", "Mostrar o nome da nota", "Exibe o destino durante o gesto.");
  }

  addToggle(key, name, desc) {
    new Setting(this.containerEl)
      .setName(name)
      .setDesc(desc)
      .addToggle((t) =>
        t.setValue(this.plugin.settings[key]).onChange(async (v) => {
          this.plugin.settings[key] = v;
          await this.plugin.saveData(this.plugin.settings);
        })
      );
  }
}
