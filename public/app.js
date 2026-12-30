const storageKey = "todo-list.tasks.v1";
const form = document.querySelector("#task-form");
const input = document.querySelector("#task");
const deadline = makeDateEditor(document.querySelector("#deadline"));
const search = document.querySelector("#task-search");
const pinDeadline = document.querySelector("#pin-deadline");
document.querySelector("#deadline .date-parts").after(pinDeadline);
const list = document.querySelector("#tasks");
const count = document.querySelector("#count");
const empty = document.querySelector("#empty");
const todayDate = document.querySelector("#today-date");
const storageError = document.querySelector("#storage-error");
const filters = [...document.querySelectorAll("[data-filter]")];
const dialog = document.querySelector("#deadline-dialog");
const newDeadline = makeDateEditor(document.querySelector("#new-deadline"));
const dateFormat = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long", timeZone: "UTC" });
const fullDateFormat = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const undoBar = document.querySelector("#undo-bar");
const undoButton = document.querySelector("#undo-delete");
const editTitle = document.querySelector("#edit-task");
const editorError = document.querySelector("#deadline-error");
const clearDeadline = document.querySelector("#clear-deadline");
const cancelDeadline = document.querySelector("#cancel-deadline");
const saveDeadline = dialog.querySelector('button[type="submit"]');
const headerFormat = new Intl.DateTimeFormat("ru", { weekday: "long", day: "numeric", month: "long" });
const emptyMessages = {
  active: "Активных задач нет.",
  today: "На сегодня задач нет.",
  overdue: "Просроченных задач нет.",
  done: "Выполненных задач пока нет.",
};

let filter = "active";
let editingTask;
let tasks = [];
let lastDeletion;
let lockDatabase;

function readTasks() {
  const saved = localStorage.getItem(storageKey);
  if (saved === null) return [];
  const records = JSON.parse(saved);
  if (!Array.isArray(records) || records.some(task =>
    !task || typeof task.text !== "string" || typeof task.done !== "boolean"
  )) {
    throw new Error("Invalid saved tasks");
  }

  return records.map((task, index) => {
    const date = typeof task.deadline === "string" ? task.deadline : "";
    const parsedDate = new Date(`${date}T00:00:00Z`);
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === date;
    return {
      id: typeof task.id === "string" ? task.id : `legacy-${index}`,
      text: task.text,
      done: task.done,
      deadline: validDate ? date : "",
    };
  });
}

function showMessage(element, message = "") {
  element.textContent = message;
  element.hidden = !message;
}

function refreshTasks() {
  try {
    tasks = readTasks();
    showMessage(storageError);
  } catch {
    showMessage(storageError, "Не удалось прочитать сохранённый список. Новые изменения не будут записаны.");
  }
  render();
}

function openLockDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("todo-list-write-lock", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("mutex");
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        lockDatabase = undefined;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error);
  });
}

async function writeWithIndexedDBLock(write) {
  lockDatabase ??= openLockDatabase().catch(error => {
    lockDatabase = undefined;
    throw error;
  });
  const database = await lockDatabase;
  return new Promise((resolve, reject) => {
    // Readwrite transactions on this store run one at a time across tabs.
    const transaction = database.transaction("mutex", "readwrite");
    let result;
    let failure;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure ?? transaction.error);
    transaction.objectStore("mutex").get(storageKey).onsuccess = () => {
      try {
        result = write();
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
  });
}

async function changeTasks(change, error = storageError) {
  function write() {
    let latest;
    try {
      latest = readTasks();
    } catch {
      return { message: "Не удалось прочитать сохранённый список. Исходная запись оставлена в браузере." };
    }
    const message = change(latest);
    if (message) return { latest, message };
    localStorage.setItem(storageKey, JSON.stringify(latest));
    return { latest };
  }

  const failed = { message: "Не удалось сохранить изменения в браузере." };
  let result;
  try {
    result = navigator.locks
      ? await navigator.locks.request(storageKey, write)
      : await writeWithIndexedDBLock(write);
  } catch {
    result = failed;
  }
  if (result.latest) tasks = result.latest;
  showMessage(error, result.message);
  if (error !== storageError && !result.message) showMessage(storageError);
  return !result.message;
}

function taskControl(id, selector) {
  return [...list.children].find(row => row.dataset.taskId === id)?.querySelector(selector);
}

function makeDateEditor(root) {
  const minYear = 1900;
  const maxYear = 2100;
  const row = document.createElement("div");
  row.className = "date-parts";
  const error = document.createElement("p");
  error.id = `${root.id}-error`;
  error.className = "date-error";
  error.setAttribute("aria-live", "polite");
  const parts = [["День", "ДД"], ["Месяц", "ММ"], ["Год", "ГГГГ"]].map(([label, placeholder]) => {
    const field = document.createElement("input");
    field.type = "text";
    field.inputMode = "numeric";
    field.autocomplete = "off";
    field.placeholder = placeholder;
    field.maxLength = placeholder.length;
    field.setAttribute("aria-label", label);
    field.setAttribute("aria-describedby", error.id);
    row.append(field);
    return field;
  });

  function showError(message = "", field) {
    error.textContent = message;
    parts.forEach(part => part.removeAttribute("aria-invalid"));
    if (field) {
      field.setAttribute("aria-invalid", "true");
      field.focus();
    }
  }

  function setValue(value) {
    const [year = "", month = "", day = ""] = value.split("-");
    [day, month, year].forEach((part, index) => { parts[index].value = part; });
    showError();
  }

  parts.forEach((field, index) => {
    field.addEventListener("input", () => {
      field.value = field.value.replace(/[^0-9]/g, "");
      showError();
      if (field.value.length === field.maxLength && parts[index + 1]) {
        parts[index + 1].select();
      }
    });
    field.addEventListener("keydown", event => {
      if (event.key === "Backspace" && !field.value && index > 0) {
        event.preventDefault();
        parts[index - 1].select();
      }
      if ([".", "/", "-"].includes(event.key) && field.value && parts[index + 1]) {
        event.preventDefault();
        parts[index + 1].select();
      }
    });
    field.addEventListener("paste", event => {
      const pasted = event.clipboardData?.getData("text").trim() ?? "";
      const local = pasted.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
      const iso = pasted.match(/^\d{4}-\d{2}-\d{2}$/);
      if (local || iso) {
        event.preventDefault();
        setValue(iso ? pasted : `${local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}`);
        parts[2].focus();
      } else if (pasted.length > field.maxLength || /[^0-9]/.test(pasted)) {
        event.preventDefault();
        showError("Введите дату в формате ДД.ММ.ГГГГ.", field);
      }
    });
  });
  const calendar = document.createElement("input");
  calendar.type = "date";
  calendar.min = `${minYear}-01-01`;
  calendar.max = `${maxYear}-12-31`;
  if (typeof calendar.showPicker === "function") {
    calendar.className = "native-calendar";
    calendar.tabIndex = -1;
    calendar.setAttribute("aria-hidden", "true");
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "calendar-trigger";
    trigger.setAttribute("aria-label", "Открыть календарь");
    trigger.addEventListener("click", () => {
      const [day, month, year] = parts.map(field => field.value);
      calendar.value = year && month && day ? `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` : "";
      calendar.showPicker();
    });
    calendar.addEventListener("change", () => setValue(calendar.value));
    row.append(calendar, trigger);
  }
  root.append(row, error);

  function read() {
    const values = parts.map(field => field.value);
    if (values.every(value => !value)) return "";
    const missing = values.indexOf("");
    if (missing !== -1) return showError("Укажите день, месяц и год.", parts[missing]);
    const [day, month, year] = values.map(Number);
    if (year < minYear || year > maxYear) return showError(`Год должен быть от ${minYear} до ${maxYear}.`, parts[2]);
    if (month < 1 || month > 12) return showError("Месяц должен быть от 1 до 12.", parts[1]);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day < 1 || day > lastDay) return showError(`В этом месяце допустимы дни от 1 до ${lastDay}.`, parts[0]);
    return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  }

  return { read, setValue };
}

function dateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function updateSummary() {
  const completed = tasks.filter(task => task.done).length;
  count.textContent = `Выполнено ${completed} из ${tasks.length}`;
  count.hidden = tasks.length === 0;
}

function updateDeadline(button, task, today) {
  const label = document.createElement("span");
  button.append(label);
  const date = task.deadline && new Date(`${task.deadline}T00:00:00Z`);
  if (!date || Number.isNaN(date.getTime())) {
    label.textContent = "Указать срок";
    button.setAttribute("aria-label", label.textContent);
    button.dataset.state = "unset";
    return;
  }
  const state = task.done ? "done" : task.deadline < today ? "overdue" : task.deadline === today ? "today" : "upcoming";
  const formatted = date.getUTCFullYear() === Number(today.slice(0, 4))
    ? dateFormat.format(date)
    : fullDateFormat.format(date);
  button.dataset.state = state;
  label.textContent = {
    overdue: `Просрочено · ${formatted}`,
    today: `Сегодня · ${formatted}`,
    upcoming: formatted,
    done: formatted,
  }[state];
}

function makeTaskRow(task, today) {
  const item = document.createElement("li");
  item.dataset.taskId = task.id;
  const label = document.createElement("label");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = task.done;
  const title = document.createElement("span");
  title.className = "task-title";
  title.textContent = task.text;
  label.append(checkbox, title);

  const due = document.createElement("button");
  due.type = "button";
  due.className = "due";
  updateDeadline(due, task, today);
  due.title = "Редактировать задачу и срок";
  due.addEventListener("click", () => {
    editingTask = task;
    showMessage(editorError);
    newDeadline.setValue(task.deadline || "");
    editTitle.value = task.text;
    editTitle.setCustomValidity("");
    dialog.returnValue = "";
    dialog.showModal();
  });

  checkbox.addEventListener("change", async () => {
    const checked = checkbox.checked;
    checkbox.disabled = true;
    await changeTasks(latest => {
      const current = latest.find(entry => entry.id === task.id);
      if (!current) return "Эту задачу уже удалили в другой вкладке.";
      current.done = checked;
    });
    render();
    (taskControl(task.id, 'input[type="checkbox"]') ?? activeFilterButton()).focus();
  });

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "remove";
  const removeLabel = document.createElement("span");
  removeLabel.textContent = "Удалить";
  remove.append(removeLabel);
  remove.setAttribute("aria-label", `Удалить задачу «${task.text}»`);
  remove.addEventListener("click", async () => {
    const neighbor = item.nextElementSibling ?? item.previousElementSibling;
    remove.disabled = true;
    let deletion;
    const saved = await changeTasks(latest => {
      const index = latest.findIndex(entry => entry.id === task.id);
      if (index === -1) return "Эту задачу уже удалили в другой вкладке.";
      const [removed] = latest.splice(index, 1);
      deletion = { task: removed, index };
    });
    render();
    if (saved) {
      lastDeletion = deletion;
      undoBar.hidden = false;
    }
    (taskControl(neighbor?.dataset.taskId, ".remove") ?? input).focus();
  });

  item.append(label, due, remove);
  return item;
}

function activeFilterButton() {
  return filters.find(button => button.dataset.filter === filter);
}

function matchesFilter(task, today, view = filter) {
  switch (view) {
    case "today": return !task.done && task.deadline === today;
    case "overdue": return !task.done && Boolean(task.deadline && task.deadline < today);
    case "done": return task.done;
    default: return !task.done;
  }
}

function normalizeSearch(value) {
  return value.trim().toLocaleLowerCase("ru").replace(/ё/g, "е");
}

function revealTask(task) {
  if (!matchesFilter(task, dateKey(new Date()))) filter = task.done ? "done" : "active";
  if (!normalizeSearch(task.text).includes(normalizeSearch(search.value))) search.value = "";
}

function render() {
  const focused = document.activeElement;
  const focusedRow = focused?.closest("#tasks > li");
  const controls = 'input[type="checkbox"], .due, .remove';
  const position = focusedRow ? [...focusedRow.querySelectorAll(controls)].indexOf(focused) : -1;
  const now = new Date();
  const today = dateKey(now);
  todayDate.dateTime = today;
  todayDate.textContent = headerFormat.format(now);
  search.hidden = tasks.length === 0;
  if (search.hidden) {
    search.value = "";
    if (focused === search) input.focus({ preventScroll: true });
  }
  const query = normalizeSearch(search.value);
  const visible = tasks.filter(task => matchesFilter(task, today) && normalizeSearch(task.text).includes(query));
  if (filter !== "done") {
    visible.sort((a, b) => (a.deadline || "9999").localeCompare(b.deadline || "9999"));
  }
  list.replaceChildren(...visible.map(task => makeTaskRow(task, today)));
  empty.textContent = query ? "Ничего не найдено." : emptyMessages[filter];
  empty.hidden = visible.length > 0;
  filters.forEach(button => button.setAttribute("aria-pressed", String(button === activeFilterButton())));
  updateSummary();
  if (position !== -1) {
    const replacement = [...list.children].find(row => row.dataset.taskId === focusedRow.dataset.taskId);
    (replacement?.querySelectorAll(controls)[position] ?? activeFilterButton()).focus({ preventScroll: true });
  }
}

search.addEventListener("input", render);

filters.forEach(button => button.addEventListener("click", () => {
  filter = button.dataset.filter;
  render();
}));

async function updateEditedTask(value, title) {
  if (value === undefined || !editingTask || saveDeadline.disabled) return;
  const original = editingTask;
  saveDeadline.disabled = clearDeadline.disabled = cancelDeadline.disabled = true;
  const saved = await changeTasks(latest => {
    const current = latest.find(entry => entry.id === original.id);
    if (!current) return "Эту задачу уже удалили в другой вкладке.";
    if (current.deadline !== original.deadline) {
      return "Срок уже изменён в другой вкладке. Закройте окно и откройте его снова.";
    }
    if (title !== original.text && current.text !== original.text) {
      return "Название уже изменили в другой вкладке. Откройте задачу снова.";
    }
    current.deadline = value;
    if (title !== original.text) current.text = title;
  }, editorError);
  saveDeadline.disabled = clearDeadline.disabled = cancelDeadline.disabled = false;
  if (saved) dialog.close();
}

dialog.querySelector("form").addEventListener("submit", event => {
  event.preventDefault();
  const title = editTitle.value.trim();
  if (!title) {
    editTitle.setCustomValidity("Введите название задачи.");
    editTitle.reportValidity();
    return;
  }
  updateEditedTask(newDeadline.read(), title);
});
editTitle.addEventListener("input", () => editTitle.setCustomValidity(""));
clearDeadline.addEventListener("click", () => {
  newDeadline.setValue("");
  saveDeadline.focus();
});
cancelDeadline.addEventListener("click", () => dialog.close());
dialog.addEventListener("cancel", event => {
  if (saveDeadline.disabled) event.preventDefault();
});
dialog.addEventListener("close", () => {
  const id = editingTask?.id;
  editingTask = undefined;
  render();
  (taskControl(id, ".due") ?? activeFilterButton()).focus();
});

undoButton.addEventListener("click", async () => {
  if (!lastDeletion) return;
  const { task, index } = lastDeletion;
  undoButton.disabled = true;
  const saved = await changeTasks(latest => {
    if (!latest.some(entry => entry.id === task.id)) latest.splice(index, 0, task);
  });
  undoButton.disabled = false;
  if (saved) {
    lastDeletion = undefined;
    undoBar.hidden = true;
    revealTask(task);
  }
  render();
  if (saved) (taskControl(task.id, 'input[type="checkbox"]') ?? input).focus();
});

function composerValues() {
  return [...form.querySelectorAll('input[type="text"], input:not([type])')].map(field => field.value);
}

pinDeadline.addEventListener("click", () => {
  const pinned = pinDeadline.getAttribute("aria-pressed") !== "true";
  if (pinned) {
    const date = deadline.read();
    if (date === undefined) return;
    if (!date) {
      document.querySelector("#deadline input").focus();
      return;
    }
  }
  pinDeadline.setAttribute("aria-pressed", String(pinned));
  pinDeadline.textContent = pinned ? "Открепить дату" : "Закрепить дату";
});

input.addEventListener("input", () => input.setCustomValidity(""));
form.addEventListener("submit", async event => {
  event.preventDefault();
  const submit = form.querySelector('button[type="submit"]');
  if (submit.disabled) return;
  const text = input.value.trim();
  if (!text) {
    input.setCustomValidity("Введите название задачи.");
    input.reportValidity();
    return;
  }
  const date = deadline.read();
  if (date === undefined) return;
  const submittedValues = composerValues();
  const focused = document.activeElement;
  submit.disabled = true;
  const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  const task = { id, text, done: false, deadline: date };
  const saved = await changeTasks(latest => {
    latest.push(task);
  });
  submit.disabled = false;
  if (!saved) return;
  revealTask(task);
  render();
  if (composerValues().every((value, index) => value === submittedValues[index])) {
    input.value = "";
    if (pinDeadline.getAttribute("aria-pressed") !== "true") deadline.setValue("");
    if (document.activeElement === focused || (focused === submit && document.activeElement === document.body)) {
      input.focus();
    }
  }
});

function refreshDate() {
  if (todayDate.dateTime !== dateKey(new Date()) && !dialog.open) render();
}

window.addEventListener("storage", event => {
  if (event.key === storageKey || event.key === null) refreshTasks();
});
window.addEventListener("focus", refreshDate);
document.addEventListener("visibilitychange", refreshDate);
setInterval(refreshDate, 1000);
refreshTasks();
