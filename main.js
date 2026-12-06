const ROOT = '20_Areas/每周时间工作台';
const HOME = `${ROOT}/每周时间工作台.md`;
const ZONE = 'Asia/Shanghai';
const INBOX = '本周未排期';
const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function localStamp(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(({type, value}) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
}

function shift(date, amount) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + amount);
  return day.toISOString().slice(0, 10);
}

function monday(date) {
  return shift(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
}

function entry(now, id, source, text, timeKind, attachments = []) {
  if ((!text.trim() && !attachments.length) || text.includes('\0')) throw new Error('请输入有效的随手记正文。');
  const {date, time} = localStamp(now);
  const folder = `${ROOT}/记录/${monday(date)}`;
  const path = `${folder}/${date}-${time.replaceAll(':', '')}-${id}.md`;
  const original = text.replace(/\r\n?/g, '\n');
  const quoted = original.split('\n').map(line => `> ${line}`).join('\n');
  const attachmentBlock = attachments.length ? `\n## 附件\n\n${attachments.map(({relative}) => `${isImage(relative) ? '!' : ''}[[${relative}]]`).join('\n\n')}\n` : '';
  const body = `---\ntitle: "随手记 ${date} ${time}"\ncreated: ${date}\nupdated: ${date}\ntype: journal\nprivacy: private\n---\n\n[[${HOME.slice(0, -3)}|每周时间工作台]]\n\n${time} · ${source} · ${timeKind}（北京时间）\n\n${quoted}\n${attachmentBlock}`;
  return {folder, path, body};
}

function isImage(path) {
  return /\.(avif|gif|jpe?g|png|webp|bmp)$/i.test(path);
}

function planDates(week) {
  return [...WEEKDAYS.map((_, i) => shift(week, i)), INBOX];
}

function planTemplate(week) {
  return `# ${week} 周计划\n\n[[${HOME.slice(0, -3)}|每周时间工作台]]\n\n${[...planDates(week), '周末回看'].map(day => `## ${day}\n`).join('\n')}`;
}

function planSections(body) {
  const lines = body.split(/\r?\n/);
  const sections = new Map();
  let section;
  let fence;
  for (const [index, line] of lines.entries()) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence || marker) {
      if (fence && marker?.[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      else if (!fence && marker) fence = marker[1];
      continue;
    }
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      if (section) section.end = index;
      section = {heading: index, end: lines.length, tasks: []};
      if (!sections.has(heading[1])) sections.set(heading[1], section);
      continue;
    }
    const task = /^- \[([ xX])\][ \t]+(\S.*)$/.exec(line);
    if (!section || !task) continue;
    let end = index + 1;
    while (/^[ \t]+\S/.test(lines[end] ?? '')) end++;
    section.tasks.push({index, end, text: task[2], done: task[1] !== ' '});
  }
  return sections;
}

function planDeletionEnd(lines, index) {
  let end = index + 1;
  for (let i = end; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    // An attached block needs at least two columns of indentation.
    if (!/^(?: {2}| ?\t)/.test(line)) break;
    end = i + 1;
  }
  return end;
}

function updatePlan(body, week, values, task) {
  const dates = planDates(week);
  const position = dates.indexOf(values.section);
  if (position < 0) throw new Error('请选择本周的日期或本周未排期。');
  const text = values.text.trim();
  if (!text || /[\r\n\0]/.test(text)) throw new Error('请输入一行计划内容。');
  if (!body) body = planTemplate(week);
  const newline = body.includes('\r\n') ? '\r\n' : '\n';
  let lines = body.split(/\r?\n/);
  const row = `- [${values.done ? 'x' : ' '}] ${text}`;
  let moved = [row];
  if (task) {
    if (planSections(body).get(values.section)?.tasks.some(item => item.index === task.index)) {
      lines[task.index] = row;
      return lines.join(newline);
    }
    moved = [row, ...lines.splice(task.index, task.end - task.index).slice(1)];
  }
  const sections = planSections(lines.join(newline));
  const destination = sections.get(values.section);
  if (destination) {
    let insertion = destination.end;
    while (insertion > destination.heading + 1 && !lines[insertion - 1].trim()) insertion--;
    lines.splice(insertion, 0, ...moved);
  } else {
    const following = [...dates.slice(position + 1), '周末回看'].map(key => sections.get(key)).find(Boolean);
    if (following) lines.splice(following.heading, 0, `## ${values.section}`, ...moved, '');
    else {
      if (lines.at(-1) !== '') lines.push('');
      lines.push(`## ${values.section}`, ...moved, '');
    }
  }
  return lines.join(newline);
}

if (require.main === module) {
  const fs = require('node:fs');
  const path = require('node:path');
  const {randomUUID} = require('node:crypto');
  try {
    const [vaultPath, source, ...args] = process.argv.slice(2);
    const received = args[0] && args[0] !== '--attachment' ? args.shift() : undefined;
    const inputs = [];
    while (args.length) {
      if (args.shift() !== '--attachment' || !args[0] || !path.isAbsolute(args[0])) throw new Error('附件须提供本地绝对路径。');
      const input = args.shift();
      if (!fs.lstatSync(input).isFile()) throw new Error('附件必须是普通文件。');
      inputs.push(input);
    }
    if (!vaultPath || !['微信', 'Hermes'].includes(source)) throw new Error('需要知识库路径及来源。');
    if (received && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(received)) {
      throw new Error('接收时间须包含时区。');
    }
    const vault = fs.realpathSync(vaultPath);
    if (!fs.statSync(path.join(vault, HOME)).isFile()) throw new Error('找不到周手账首页。');
    const id = randomUUID();
    const now = received ? new Date(received) : new Date();
    const {date} = localStamp(now);
    const attachmentDir = `${ROOT}/记录/${monday(date)}/附件`;
    const attachments = [...new Set(inputs)].map((input, index) => {
      const name = path.basename(input).replace(/[\[\]#^|!<>:\x00-\x1f\x7f\\]/g, '_');
      const suffix = path.extname(name);
      const stem = [...name.slice(0, name.length - suffix.length)].slice(0, 42).join('');
      return {input, relative: `${attachmentDir}/${id}-${index + 1}/${stem || '附件'}${suffix.slice(0, 15)}`};
    });
    const item = entry(now, id, source, fs.readFileSync(0, 'utf8'), received ? '接收时间' : '处理时间', attachments);
    const ensureDirectory = relative => {
      let current = vault;
      for (const component of relative.split('/')) {
        current = path.join(current, component);
        try { fs.mkdirSync(current); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
        if (!fs.lstatSync(current).isDirectory()) throw new Error('记录目录必须是普通目录。');
      }
    };
    const destination = path.join(vault, item.path);
    const created = [];
    const temp = `${destination}.pending`;
    try {
      ensureDirectory(item.folder);
      for (const {input, relative} of attachments) {
        ensureDirectory(path.posix.dirname(relative));
        const copy = path.join(vault, relative);
        fs.copyFileSync(input, copy, fs.constants.COPYFILE_EXCL);
        created.push(copy);
      }
      fs.writeFileSync(temp, item.body, {encoding: 'utf8', flag: 'wx'});
      created.push(temp);
      if (fs.readFileSync(temp, 'utf8') !== item.body) throw new Error('回读不一致，请检查目标记录。');
      fs.renameSync(temp, destination);
    } catch (error) {
      for (const file of created.reverse()) fs.rmSync(file, {force: true});
      throw error;
    }
    console.log(item.path);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  const {Plugin, MarkdownRenderChild, Modal, TFile, TFolder} = require('obsidian');

  function editActions(modal, form, label, save, remove, warning) {
    const status = form.createDiv({attr: {role: 'status'}});
    const actions = form.createDiv('week-journal-plan-actions');
    const del = actions.createEl('button', {text: '删除', cls: 'mod-warning', attr: {type: 'button'}});
    const cancel = actions.createEl('button', {text: '取消', attr: {type: 'button'}});
    const submit = actions.createEl('button', {text: `保存${label}`, cls: 'mod-cta', attr: {type: 'submit'}});
    const confirmation = form.createDiv();
    confirmation.hidden = true;
    confirmation.createEl('p', {text: warning});
    const choices = confirmation.createDiv('week-journal-plan-actions');
    const back = choices.createEl('button', {text: '返回编辑', attr: {type: 'button'}});
    const confirm = choices.createEl('button', {text: '确认删除', cls: 'mod-warning', attr: {type: 'button'}});

    const run = async operation => {
      const buttons = [del, cancel, submit, back, confirm];
      buttons.forEach(button => { button.disabled = true; });
      status.setText('');
      try {
        await operation();
        modal.close();
      } catch (error) {
        status.setText(error.message);
      } finally {
        buttons.forEach(button => { button.disabled = false; });
      }
    };
    del.onclick = () => {
      actions.style.display = 'none';
      confirmation.hidden = false;
      back.focus();
    };
    back.onclick = () => {
      confirmation.hidden = true;
      actions.style.display = '';
      del.focus();
    };
    confirm.onclick = () => run(remove);
    cancel.onclick = () => modal.close();
    form.onsubmit = event => {
      event.preventDefault();
      if (submit.disabled || !confirmation.hidden) return;
      return run(save);
    };
  }

  class PlanModal extends Modal {
    constructor(app, week, section, task, savePlan, deletePlan) {
      super(app);
      Object.assign(this, {week, section, task, savePlan, deletePlan});
    }

    onOpen() {
      this.setTitle('调整计划');
      const form = this.contentEl.createEl('form', {cls: 'week-journal-plan-form'});
      const field = (label, tag, options) => form.createEl('label', {text: label}).createEl(tag, options);
      const input = field('计划内容', 'textarea', {attr: {rows: '2', required: '', inputmode: 'text'}});
      input.value = this.task?.text ?? '';
      const section = field('安排到', 'select');
      planDates(this.week).forEach((date, index) => {
        section.createEl('option', {attr: {value: date}, text: index < 7 ? `${WEEKDAYS[index]} ${date.slice(5)}` : date});
      });
      section.value = this.section;
      const completion = field('已完成', 'input', {attr: {type: 'checkbox'}});
      completion.checked = this.task.done;
      editActions(this, form, '计划', () => this.savePlan({section: section.value, text: input.value, done: completion.checked}),
        this.deletePlan, '确定从周计划中删除这条计划及其附注？');
    }
  }

  class NoteModal extends Modal {
    constructor(app, original, saveNote, deleteNote) {
      super(app);
      Object.assign(this, {original, saveNote, deleteNote});
    }

    onOpen() {
      this.setTitle('编辑随手记');
      const form = this.contentEl.createEl('form', {cls: 'week-journal-note-form'});
      const input = form.createEl('textarea', {attr: {rows: '6', required: '', 'aria-label': '随手记正文'}});
      input.value = this.original;
      editActions(this, form, '随手记', async () => {
        if (!input.value.trim()) throw new Error('请输入随手记正文。');
        if (input.value !== this.original) await this.saveNote(input.value);
      }, this.deleteNote, '确定将这条随手记移到 Vault 回收站？附件文件会保留。');
    }
  }

  class WeekView extends MarkdownRenderChild {
    constructor(root, app) {
      super(root);
      this.app = app;
      this.week = monday(localStamp().date);
      this.revision = 0;
    }

    onload() {
      const root = this.containerEl;
      root.addClass('week-journal');
      this.registerDomEvent(root.ownerDocument.defaultView, 'blur', () => this.cancelPlanDrag?.());
      const toolbar = root.createDiv('week-journal-toolbar');
      this.range = toolbar.createEl('h2', {cls: 'week-journal-range'});
      const nav = toolbar.createDiv('week-journal-nav');
      const button = (label, text, action) => {
        const control = nav.createEl('button', {text, attr: {type: 'button', 'aria-label': label, title: label}});
        this.registerDomEvent(control, 'click', action);
      };
      const select = date => {
        this.week = date;
        void this.refresh();
      };
      button('上一周', '‹', () => select(shift(this.week, -7)));
      button('本周', '本周', () => select(monday(localStamp().date)));
      button('下一周', '›', () => select(shift(this.week, 7)));
      const form = root.createEl('form', {cls: 'week-journal-capture'});
      const controls = form.createDiv('week-journal-capture-controls');
      const modes = controls.createDiv({cls: 'week-journal-modes', attr: {role: 'group', 'aria-label': '记录类型'}});
      const modeInputs = ['随手记', '计划'].map((text, index) => {
        const label = modes.createEl('label');
        const radio = label.createEl('input', {attr: {type: 'radio', name: 'capture-kind', value: index ? 'plan' : 'note'}});
        radio.checked = index === 0;
        label.createSpan({text});
        return radio;
      });
      const input = form.createEl('textarea', {attr: {rows: '2', 'aria-label': '随手记或计划正文', inputmode: 'text'}});
      const save = controls.createEl('button', {cls: 'mod-cta', attr: {type: 'submit'}});
      this.status = form.createDiv({cls: 'week-journal-status', attr: {role: 'status'}});
      this.days = root.createDiv('week-journal-days');
      const isPlan = () => modeInputs[1].checked;
      const updateMode = () => {
        input.placeholder = isPlan() ? '要做什么？' : '现在想记什么？';
        save.setText(isPlan() ? '添加计划' : '保存随手记');
        this.status.setText('');
      };
      for (const radio of modeInputs) this.registerDomEvent(radio, 'change', updateMode);
      updateMode();
      this.registerDomEvent(input, 'keydown', event => {
        if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
        if (!((isPlan() && !event.shiftKey) || event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        form.requestSubmit();
      });
      this.registerDomEvent(form, 'submit', async event => {
        event.preventDefault();
        if (save.disabled || !input.value.trim()) return;
        const plan = isPlan();
        const text = input.value;
        const week = this.week;
        save.disabled = true;
        try {
          if (plan) {
            await this.savePlan(week, this.planPath(week), '', {section: INBOX, text, done: false});
            this.status.setText('已放入本周未排期');
          } else {
            const now = new Date();
            const item = entry(now, globalThis.crypto.randomUUID(), 'Obsidian', text, '记录时间');
            await this.ensureFolder(item.folder);
            const file = await this.app.vault.create(item.path, item.body);
            if ((await this.app.vault.read(file)) !== item.body) throw new Error('记录已创建，回读不一致，请先检查记录。');
            this.status.setText('已记到今天');
            if (this.week === week) select(monday(localStamp(now).date));
          }
          if (input.value === text) input.value = '';
        } catch (error) {
          this.status.setText(error.message);
        } finally {
          save.disabled = false;
        }
      });
      const redraw = file => {
        if (file.path.startsWith(`${ROOT}/记录/`) || file.path.startsWith(`${ROOT}/周页/`)) void this.refresh();
      };
      for (const event of ['create', 'modify', 'delete']) this.registerEvent(this.app.vault.on(event, redraw));
      this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
        redraw(file);
        if (oldPath.startsWith(`${ROOT}/`)) void this.refresh();
      }));
      void this.refresh();
    }

    async ensureFolder(path) {
      let current = '';
      for (const part of path.split('/')) {
        current = current ? `${current}/${part}` : part;
        if (this.app.vault.getAbstractFileByPath(current) instanceof TFolder) continue;
        try { await this.app.vault.createFolder(current); }
        catch (error) {
          if (!(this.app.vault.getAbstractFileByPath(current) instanceof TFolder)) throw error;
        }
      }
    }

    planPath(week) {
      return `${ROOT}/周页/${week} 周计划.md`;
    }

    async savePlan(week, path, original, values, task) {
      const vault = this.app.vault;
      const apply = body => {
        if (task && body !== original) throw new Error('周计划已更新，请重新操作。');
        return updatePlan(body, week, values, task);
      };
      let file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) {
        if (task) throw new Error('找不到原周计划，请重新打开工作台。');
        await this.ensureFolder(`${ROOT}/周页`);
        const initial = apply('');
        try { await vault.create(path, initial); }
        catch (error) {
          file = vault.getAbstractFileByPath(path);
          if (!(file instanceof TFile)) throw error;
          await vault.process(file, apply);
        }
      } else await vault.process(file, apply);
      void this.refresh();
    }

    bindPlanDrag(row, week, path, original, section, task) {
      let gesture;
      let suppressClick = false;
      const doc = row.ownerDocument;
      const win = doc.defaultView;
      const dropTarget = (x, y) => {
        const target = doc.elementFromPoint(x, y)?.closest('[data-section]');
        return target && this.days.contains(target) && target.dataset.section !== section ? target : null;
      };
      const positionCard = (x, y) => {
        const {card, target} = gesture;
        card.style.transform = `translate3d(${x + 12}px, ${y + 12}px, 0)`;
        const next = dropTarget(x, y);
        if (next === target) return;
        target?.classList.remove('week-journal-drop-active');
        next?.classList.add('week-journal-drop-active');
        gesture.target = next;
      };
      const reset = () => {
        if (!gesture) return;
        const {id, timer, card, target, capture} = gesture;
        gesture = undefined;
        if (this.cancelPlanDrag === reset) this.cancelPlanDrag = undefined;
        win.clearTimeout(timer);
        card?.remove();
        target?.classList.remove('week-journal-drop-active');
        row.classList.remove('week-journal-dragging');
        this.days.classList.remove('week-journal-is-dragging');
        if (capture.hasPointerCapture(id)) capture.releasePointerCapture(id);
      };
      row.addEventListener('pointerdown', event => {
        if ((event.pointerType === 'touch' && !event.target.closest('.week-journal-drag-handle')) || event.button !== 0 || !event.isPrimary || event.target.closest('input')) return;
        this.cancelPlanDrag?.();
        suppressClick = false;
        const press = {id: event.pointerId, x: event.clientX, y: event.clientY, target: null, touch: event.pointerType === 'touch', capture: event.target.closest('.week-journal-drag-handle') || row};
        gesture = press;
        this.cancelPlanDrag = reset;
        press.timer = win.setTimeout(() => {
          if (gesture !== press || this.week !== week || !row.isConnected || (!press.touch && !doc.hasFocus())) {
            reset();
            return;
          }
          press.capture.setPointerCapture(press.id);
          suppressClick = true;
          const card = doc.createElement('div');
          card.className = 'week-journal-drag-card';
          card.setAttribute('aria-hidden', 'true');
          card.textContent = `${task.done ? '✓' : '○'}  ${task.text}`;
          doc.body.append(card);
          press.card = card;
          row.classList.add('week-journal-dragging');
          this.days.classList.add('week-journal-is-dragging');
          positionCard(press.x, press.y);
        }, 500);
      });
      row.addEventListener('pointermove', event => {
        if (!gesture || event.pointerId !== gesture.id) return;
        if (!(event.buttons & 1)) { reset(); return; }
        if (gesture.card) {
          positionCard(event.clientX, event.clientY);
        } else if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 6) {
          suppressClick = true;
          reset();
        }
      });
      row.addEventListener('contextmenu', event => {
        if (event.target.closest('.week-journal-drag-handle')) event.preventDefault();
      });
      row.addEventListener('pointerleave', () => { if (!gesture?.card) reset(); });
      row.addEventListener('pointercancel', reset);
      row.addEventListener('lostpointercapture', reset);
      row.addEventListener('pointerup', async event => {
        if (gesture?.id !== event.pointerId) return;
        const destination = gesture.card ? dropTarget(event.clientX, event.clientY)?.dataset.section : undefined;
        reset();
        if (!destination) return;
        try {
          await this.savePlan(week, path, original, {section: destination, text: task.text, done: task.done}, task);
          this.status.setText(destination === INBOX ? '已移回本周未排期' : `已安排到 ${destination.slice(5)}`);
        } catch (error) {
          this.status.setText(error.message);
        }
      });
      row.addEventListener('click', event => {
        if (!suppressClick || event.detail === 0) return;
        event.stopPropagation();
        event.preventDefault();
        suppressClick = false;
      }, true);
    }

    onunload() {
      this.revision++;
      this.cancelPlanDrag?.();
    }

    async refresh() {
      this.cancelPlanDrag?.();
      const revision = ++this.revision;
      const week = this.week;
      const today = localStamp().date;
      this.range.setText(`${week} 至 ${shift(week, 6)}`);
      const folder = this.app.vault.getAbstractFileByPath(`${ROOT}/记录/${week}`);
      const entries = folder instanceof TFolder ? folder.children.filter(file => file instanceof TFile && file.extension === 'md').sort((a,b) => a.name.localeCompare(b.name)) : [];
      const planPath = this.planPath(week);
      const planFile = this.app.vault.getAbstractFileByPath(planPath);
      try {
        const records = await Promise.all(entries.map(async file => [file, await this.app.vault.read(file)]));
        const plan = planFile instanceof TFile ? await this.app.vault.read(planFile) : '';
        if (revision !== this.revision) return;
        this.cancelPlanDrag?.();
        this.days.empty();
        let finished = 0;
        let total = 0;
        const progress = this.days.createDiv('week-journal-progress');
        const sections = planSections(plan);
        const lines = plan.split(/\r?\n/);
        const editItem = (section, task) => new PlanModal(this.app, week, section, task,
          values => this.savePlan(week, planPath, plan, values, task), async () => {
            const vault = this.app.vault;
            if (vault.getAbstractFileByPath(planPath) !== planFile) throw new Error('找不到原周计划，请重新打开工作台。');
            await vault.process(planFile, current => {
              if (current !== plan) throw new Error('周计划已更新，请重新打开后再删除。');
              const remaining = current.split(/\r?\n/);
              remaining.splice(task.index, planDeletionEnd(remaining, task.index) - task.index);
              return remaining.join(current.includes('\r\n') ? '\r\n' : '\n');
            });
            await this.refresh();
          }).open();
        const openPlan = async () => {
          try {
            let file = this.app.vault.getAbstractFileByPath(planPath);
            if (!(file instanceof TFile)) {
              await this.ensureFolder(`${ROOT}/周页`);
              try { file = await this.app.vault.create(planPath, planTemplate(week)); }
              catch (error) {
                file = this.app.vault.getAbstractFileByPath(planPath);
                if (!(file instanceof TFile)) throw error;
              }
            }
            await this.app.workspace.getLeaf(false).openFile(file);
          } catch (error) { progress.setText(error.message); }
        };
        const showPlan = (target, title, fallback) => {
          const section = sections.get(title);
          let hasContent = false;
          if (section) {
            const tasks = new Map(section.tasks.map(task => [task.index, task]));
            for (let index = section.heading + 1; index < section.end; index++) {
              const line = lines[index];
              if (!line.trim()) continue;
              hasContent = true;
              const task = tasks.get(index);
              if (!task) {
                target.createDiv({cls: 'week-journal-plan-text', text: line});
                continue;
              }
              const done = task.done;
              total++;
              if (done) finished++;
              const row = target.createDiv(`week-journal-task${done ? ' week-journal-done' : ''}`);
              const toggle = row.createEl('input', {cls: 'week-journal-task-toggle', attr: {type: 'checkbox', 'aria-label': `标记完成：${task.text}`}});
              toggle.checked = done;
              toggle.onchange = async () => {
                const checked = toggle.checked;
                toggle.disabled = true;
                try {
                  await this.app.vault.process(planFile, body => {
                    if (body !== plan) throw new Error('周计划已更新，请重新操作。');
                    const newline = body.includes('\r\n') ? '\r\n' : '\n';
                    const current = body.split(/\r?\n/);
                    current[task.index] = current[task.index].replace(/^- \[[ xX]\]/, `- [${checked ? 'x' : ' '}]`);
                    return current.join(newline);
                  });
                } catch (error) {
                  this.status.setText(error.message);
                }
                await this.refresh();
              };
              if (title === '周末回看') row.createSpan({text: task.text});
              else {
                const button = row.createEl('button', {text: task.text, attr: {'aria-label': `调整计划：${task.text}`}});
                button.onclick = () => editItem(title, task);
                row.classList.add('week-journal-draggable');
                const handle = row.createEl('button', {cls: 'week-journal-drag-handle', text: '⠿',
                  attr: {type: 'button', 'aria-label': '按住拖动计划'}});
                handle.onclick = () => editItem(title, task);
                this.bindPlanDrag(row, week, planPath, plan, title, task);
              }
            }
          }
          if (!hasContent) target.createDiv({cls: 'week-journal-muted', text: fallback});
        };
        const actions = this.days.createDiv('week-journal-plan-actions');
        actions.append(progress);
        const edit = actions.createEl('button', {text: '周计划原文', attr: {type: 'button'}});
        edit.onclick = openPlan;
        const inbox = this.days.createDiv({cls: 'week-journal-extra week-journal-inbox', attr: {'data-section': INBOX}});
        inbox.createEl('h3', {text: INBOX});
        showPlan(inbox, INBOX, '暂无待排计划');
        const grid = this.days.createDiv('week-journal-grid');
        for (const [index, day] of WEEKDAYS.entries()) {
          const date = shift(week, index);
          const card = grid.createDiv({cls: `week-journal-day${date === today ? ' week-journal-today' : ''}`, attr: {'data-section': date}});
          card.createEl('h3', {text: `${day} ${date.slice(5)}${date === today ? ' · 今天' : ''}`});
          showPlan(card.createDiv('week-journal-plan'), date, '无安排');
          const notes = card.createDiv('week-journal-notes');
          for (const [file, content] of records.filter(([file]) => file.name.startsWith(`${date}-`))) {
            const body = /^(\d\d:\d\d:\d\d · [^\r\n]+\r?\n\r?\n)((?:^>(?: [^\r\n]*)?(?:\r?\n|$))+)/m.exec(content);
            const time = body?.[1] ?? content.split(/\r?\n/).find(line => /^\d\d:\d\d:\d\d · /.test(line));
            const original = body?.[2].replace(/\r?\n$/, '').split(/\r?\n/).map(line => line.slice(2)).join('\n');
            const note = notes.createEl('details', {cls: 'week-journal-note', attr: {open: ''}});
            note.createEl('summary', {text: time ? `${time.slice(0,5)} · 随手记` : '随手记'});
            if (body) {
              const edit = note.createEl('button', {cls: 'week-journal-original', text: original || '添加正文', attr: {type: 'button', title: '编辑随手记'}});
              const path = file.path;
              edit.onclick = () => new NoteModal(this.app, original, async text => {
                await this.app.vault.process(file, current => {
                  if (current !== content) throw new Error('随手记已更新，请重新打开后再编辑。');
                  const newline = body[1].includes('\r\n') ? '\r\n' : '\n';
                  const start = body.index + body[1].length;
                  const quoted = text.split('\n').map(line => `> ${line}`).join(newline);
                  const terminator = /\r?\n$/.test(body[2]) ? newline : '';
                  return current.slice(0, start) + quoted + terminator + current.slice(start + body[2].length);
                });
                await this.refresh();
              }, async () => {
                const vault = this.app.vault;
                if (vault.getAbstractFileByPath(path) !== file || (await vault.read(file)) !== content || file.path !== path) {
                  throw new Error('随手记已更新，请重新打开后再删除。');
                }
                await vault.trash(file, false);
                if (vault.getAbstractFileByPath(path) === file) throw new Error('未能移到回收站，请重试。');
                await this.refresh();
              }).open();
            } else {
              note.createDiv({cls: 'week-journal-original', text: content});
            }
            const attachmentBlock = body ? content.slice(body.index + body[0].length) : '';
            if (/^\r?\n## 附件\r?\n/.test(attachmentBlock)) {
              const prefix = `${ROOT}/记录/${week}/附件/`;
              for (const match of attachmentBlock.matchAll(/^!?\[\[([^\]\r\n]+)\]\]\r?$/gm)) {
                const relative = match[1];
                if (!relative.startsWith(prefix) || !/^[a-f0-9-]+-\d+\/[^/]+$/.test(relative.slice(prefix.length))) continue;
                const attachment = this.app.vault.getAbstractFileByPath(relative);
                const name = relative.split('/').at(-1);
                if (attachment instanceof TFile && isImage(relative)) {
                  note.createEl('img', {cls: 'week-journal-attachment-image', attr: {src: this.app.vault.getResourcePath(attachment), alt: name, loading: 'lazy'}});
                }
                const fileLink = note.createEl('a', {cls: 'week-journal-attachment-link', text: name, href: '#'});
                fileLink.onclick = event => {
                  event.preventDefault();
                  void this.app.workspace.openLinkText(relative, file.path);
                };
              }
            }
            const link = note.createEl('a', {text: '打开原文', href: '#'});
            link.onclick = event => {
              event.preventDefault();
              void this.app.workspace.getLeaf(false).openFile(file);
            };
          }
        }
        const review = this.days.createDiv('week-journal-extra');
        review.createEl('h3', {text: '周末回看'});
        showPlan(review, '周末回看', '暂无');
        progress.setText(`${finished} / ${total} 项已完成 · ${records.length} 条随手记`);
      } catch (error) {
        if (revision === this.revision) this.days.setText(`读取周手账失败。${error.message}`);
      }
    }
  }

  module.exports = class WeekJournal extends Plugin {
    onload() {
      this.registerMarkdownCodeBlockProcessor('week-journal', (_source, el, ctx) => {
        ctx.addChild(new WeekView(el, this.app));
      });
      this.addCommand({id: 'open', name: '打开每周时间工作台', callback: () => {
        void this.app.workspace.openLinkText(HOME, '', false, {state: {mode: 'preview'}});
      }});
    }
  };
}
