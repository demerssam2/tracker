// ===== Settings (persisted) =====
let settings = JSON.parse(localStorage.getItem("settings")) || { defaultUnit: "kg", appearance: "light" };

function applyAppearance() {
  document.body.classList.toggle('dark', settings.appearance === 'dark');
}
function openSettings() {
  document.getElementById("defaultUnit").value = settings.defaultUnit || "kg";
  document.getElementById("appearance").value = settings.appearance || "light";
  document.getElementById("settingsModal").style.display = "flex";
}
function closeSettings() {
  document.getElementById("settingsModal").style.display = "none";
}
function saveSettings() {
  settings.defaultUnit = document.getElementById("defaultUnit").value;
  settings.appearance = document.getElementById("appearance").value;
  localStorage.setItem("settings", JSON.stringify(settings));
  applyAppearance();
  closeSettings();
  renderProgress();
}
applyAppearance();

// ===== Workouts (persisted) =====
let workouts = JSON.parse(localStorage.getItem("workouts")) || [];
let editIndex = null;
let difficultyChart, weightChart;

// ===== Timers =====
let activeRowIndex = null;       // which row's stopwatch is running
let rowTimers = [];              // per-row stopwatch intervals
let workoutTimer = null;         // global workout timer interval
let workoutSeconds = 0;          // live total workout time (seconds)
let workoutStarted = false; // <-- new flag

// --- Unit conversion helpers ---
function toDefaultUnit(value, unit) {
  const def = settings.defaultUnit || "kg";
  if (!value) return 0;
  value = parseFloat(value) || 0;
  if (unit === def) return value;
  if (def === "kg" && unit === "lbs") return value * 0.453592;
  if (def === "lbs" && unit === "kg") return value * 2.20462;
  return value;
}

// --- Format helper ---
function formatTime(secs) {
  const s = Math.max(0, parseInt(secs) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60).toString().padStart(2, "0");
  const ss = (s % 60).toString().padStart(2, "0");
  return h > 0 ? `${h}:${m}:${ss}` : `${m}:${ss}`;
}

// ===== Row builders =====
function addExercise(ex = {}) {
  const table = document.getElementById("workoutTable");
  const row = table.insertRow(-1);
  const unit = ex.unit || settings.defaultUnit;

  row.innerHTML = `
    <td class="time-cell time-col"><span class="time-display" data-seconds="${ex.time || 0}">${formatTime(ex.time || 0)}</span></td>
    <td class="exercise-cell"><input type="text" placeholder="Exercise" value="${ex.name || ''}"></td>
    <td class="sets-cell"><input type="number" min="1" value="${ex.sets || 3}"></td>
    <td class="reps-cell"><input type="number" min="1" value="${ex.reps ?? 10}"></td>
    <td class="weight-cell">
      <div class="weight-line">
        <input type="number" min="0" class="single-weight" value="${ex.dropset ? '' : (Array.isArray(ex.weights) ? (ex.weights[0] ?? 0) : (ex.weight ?? 0))}">
        <select class="unit-select">
          <option value="kg" ${unit==='kg'?'selected':''}>kg</option>
          <option value="lbs" ${unit==='lbs'?'selected':''}>lbs</option>
        </select>
        <label><input type="checkbox" class="dropset-checkbox" ${ex.dropset ? 'checked' : ''}> Drop set</label>
      </div>
      <div class="dropset-inputs" style="display:${ex.dropset ? '' : 'none'};"></div>
    </td>
    <td class="difficulty-cell"><input type="range" min="1" max="10" value="${ex.difficulty || 5}" class="difficulty-slider"><span class="difficulty-value">${ex.difficulty || 5}</span></td>
    <td class="notes-cell"><input type="text" placeholder="Notes" value="${ex.notes || ''}"></td>
    <td><button onclick="removeRow(this)">X</button></td>
    <td class="done-col"><button onclick="completeRow(this.closest('tr'))">✓</button></td>
  `;

  addRowListeners(row);
  if (ex.dropset) {
    toggleDropSet(row.querySelector('.dropset-checkbox'), Array.isArray(ex.weights) ? ex.weights : []);
  }
}

function addBreak(br = {}) {
  const table = document.getElementById("workoutTable");
  const row = table.insertRow(-1);
  row.className = "break-row";
  row.innerHTML = `
    <td class="time-cell time-col"><span class="time-display" data-seconds="${br.time || 0}">${formatTime(br.time || 0)}</span></td>
    <td class="break-cell" colspan="6" style="text-align:center;">
      Break: <input type="number" min="1" value="${br.duration || 60}"> sec
    </td>
    <td><button onclick="removeRow(this)">X</button></td>
    <!-- no Done col for breaks -->
  `;
  const input = row.querySelector('input');
  row.dataset.plannedDuration = input ? (parseInt(input.value) || 0) : (parseInt(br.duration) || 0);
}

// ===== Stopwatch handling =====
function startRowTimer(index) {
  const rows = Array.from(document.getElementById("workoutTable").rows).slice(1);
  if (index < 0 || index >= rows.length) return;

  // Stop any currently active stopwatch
  if (activeRowIndex !== null && activeRowIndex !== index) {
    stopRowTimer(activeRowIndex);
  }

  const row = rows[index];
  const display = row.querySelector(".time-display");
  if (!display) return;

  let elapsed = parseInt(display.dataset.seconds || "0");
  if (rowTimers[index]) clearInterval(rowTimers[index]);

  rowTimers[index] = setInterval(() => {
    elapsed++;
    display.dataset.seconds = elapsed;
    display.textContent = formatTime(elapsed);
  }, 1000);

  activeRowIndex = index;
}

function stopRowTimer(index) {
  if (rowTimers[index]) {
    clearInterval(rowTimers[index]);
    rowTimers[index] = null;
  }
  if (activeRowIndex === index) activeRowIndex = null;
}

function computeTotalFromRows() {
  const rows = Array.from(document.getElementById("workoutTable").rows).slice(1);
  return rows.reduce((sum, r) => sum + (parseInt(r.querySelector('.time-display')?.dataset.seconds || '0') || 0), 0);
}

// ===== Global workout timer =====
function startWorkoutTimer() {
  const display = document.getElementById("workoutTotalTimer");
  workoutSeconds = 0;
  if (workoutTimer) clearInterval(workoutTimer);
  workoutTimer = setInterval(() => {
    workoutSeconds++;
    display.textContent = "Total Time: " + formatTime(workoutSeconds);
  }, 1000);
}
function stopWorkoutTimer() {
  if (workoutTimer) {
    clearInterval(workoutTimer);
    workoutTimer = null;
  }
}

function startWorkout() {
  const btn = document.getElementById("startWorkoutBtn");
  const table = document.getElementById("workoutTable");
  const rows = Array.from(table.rows).slice(1);

  if (btn.dataset.active === "true") {
    // End workout
    endWorkout();
    btn.textContent = "Start Workout";
    btn.dataset.active = "false";
  } else {
    if (!rows.length) {
      alert("Add at least one row first.");
      return;
    }
    // ---- START workout ----
    // show Time/Done columns and the total timer
    table.classList.add("show-workout");

    const timerDisplay = document.getElementById("workoutTotalTimer");
    timerDisplay.style.display = "block";
    timerDisplay.textContent = "Total Time: 00:00";

    workoutStarted = true; // <-- mark that we actually started

    startRowTimer(0);
    if (rows[0].classList.contains("break-row")) {
      startBreakCountdown(rows[0]);
    }
    startWorkoutTimer();

    btn.textContent = "End Workout";
    btn.dataset.active = "true";
  }
}

function endWorkout() {
  // stop all row stopwatches
  rowTimers.forEach((id, idx) => {
    if (id) clearInterval(id);
    rowTimers[idx] = null;
  });
  activeRowIndex = null;

  // stop global timer (keep final workoutSeconds; don't overwrite display text)
  stopWorkoutTimer();

  // stop all break countdowns & remove flashing
  const table = document.getElementById("workoutTable");
  const rows = Array.from(table.rows).slice(1);
  rows.forEach(r => {
    if (r._countdown) {
      clearInterval(r._countdown);
      r._countdown = null;
    }
    r.classList.remove("flash-bg");
  });

  // hide Time/Done columns after ending
  table.classList.remove("show-workout");

  // IMPORTANT: do NOT set workoutStarted = false here;
  // we want saving to still capture the time from this session.
}


// ===== Break countdown (planned) =====
function startBreakCountdown(breakRow) {
  const cell = breakRow.querySelector(".break-cell");
  const input = breakRow.querySelector("input");

  // Determine planned duration; prefer input value, else stored dataset
  let planned = input ? (parseInt(input.value) || 0) : (parseInt(breakRow.dataset.plannedDuration) || 0);
  if (!planned) planned = 60;
  breakRow.dataset.plannedDuration = planned; // keep it for saving later

  // Clear and build countdown UI (keep stopwatch in the left column)
  cell.innerHTML = "";

  let timeLeft = planned;
  const display = document.createElement("span");
  display.className = "break-countdown";
  cell.appendChild(display);

  // Controls
  const btnAdd = document.createElement("button");
  btnAdd.textContent = "+10s";
  const btnSub = document.createElement("button");
  btnSub.textContent = "-10s";
  const btnReset = document.createElement("button");
  btnReset.textContent = "Reset";
  const btnSkip = document.createElement("button");
  btnSkip.textContent = "Skip";

  cell.append(" ");
  cell.appendChild(btnAdd);
  cell.appendChild(btnSub);
  cell.appendChild(btnReset);
  cell.appendChild(btnSkip);

  function updateDisplay() {
    if (timeLeft <= 0) {
      display.textContent = "Break complete!";
      breakRow.classList.remove("flash-bg");
      breakRow.classList.add("break-done");

      if (breakRow._countdown) {
        clearInterval(breakRow._countdown);
        breakRow._countdown = null;
      }

      // stop stopwatch for this row, start next row stopwatch
      const rows = Array.from(document.getElementById("workoutTable").rows).slice(1);
      const idx = rows.indexOf(breakRow);
      stopRowTimer(idx);
      if (idx + 1 < rows.length) {
        startRowTimer(idx + 1);
        // If next row is also a break, start its countdown too
        const nextRow = rows[idx + 1];
        if (nextRow.classList.contains("break-row")) {
          startBreakCountdown(nextRow);
        }
      }
    } else {
      display.textContent = `Break: ${timeLeft}s`;
      if (timeLeft <= 10) {
        breakRow.classList.add("flash-bg");
      } else {
        breakRow.classList.remove("flash-bg");
      }
    }
  }

  function restartCountdown() {
    if (timeLeft > 0 && !breakRow._countdown) {
      breakRow._countdown = setInterval(() => {
        timeLeft--;
        updateDisplay();
      }, 1000);
    }
  }

  function clearCompleteState() {
    breakRow.classList.remove("break-done");
  }

  // Button handlers
  btnAdd.onclick = () => { timeLeft += 10; clearCompleteState(); updateDisplay(); restartCountdown(); };
  btnSub.onclick = () => { timeLeft = Math.max(0, timeLeft - 10); clearCompleteState(); updateDisplay(); restartCountdown(); };
  btnReset.onclick = () => { timeLeft = planned; clearCompleteState(); updateDisplay(); restartCountdown(); };
  btnSkip.onclick = () => { timeLeft = 0; updateDisplay(); };

  // Start countdown now
  updateDisplay();
  restartCountdown();
}

// ===== Completing a row (exercise or break) =====
function completeRow(row) {
  const table = document.getElementById("workoutTable");
  const rows = Array.from(table.rows).slice(1);
  const idx = rows.indexOf(row);

  row.classList.add("exercise-done");

  // If this is a break currently counting down, finish it immediately
  if (row.classList.contains("break-row")) {
    if (row._countdown) {
      clearInterval(row._countdown);
      row._countdown = null;
    }
    row.classList.remove("flash-bg");
    row.classList.add("break-done");
  }

  // stop this row's stopwatch
  stopRowTimer(idx);

  // start next row stopwatch; if next is a break, also start its countdown
  if (idx + 1 < rows.length) {
    const nextRow = rows[idx + 1];
    startRowTimer(idx + 1);
    if (nextRow.classList.contains("break-row")) {
      startBreakCountdown(nextRow);
    }
  }  else {
    // no next row → workout finished
    endWorkout();
    const btn = document.getElementById("startWorkoutBtn");
    btn.textContent = "Start Workout";
    btn.dataset.active = "false";
  }
}

// ===== Row listeners / dropset handling =====
function addRowListeners(row) {
  const repsNumber = row.querySelector('.reps-cell input[type="number"]');
  const dropsetCb = row.querySelector('.dropset-checkbox');
  const slider = row.querySelector('.difficulty-slider');
  const sliderValue = row.querySelector('.difficulty-value');

  if (repsNumber) {
    repsNumber.addEventListener('input', () => updateDropSetInputs(repsNumber));
  }
  if (dropsetCb) {
    dropsetCb.addEventListener('change', (e) => toggleDropSet(e.target));
  }
  if (slider && sliderValue) {
    slider.addEventListener('input', () => {
      sliderValue.textContent = slider.value;
    });
  }
}

function toggleDropSet(checkbox, restoreValues = []) {
  const row = checkbox.closest('tr');
  const dropsetContainer = row.querySelector('.dropset-inputs');
  const singleWeight = row.querySelector('.single-weight');
  const repsInput = row.querySelector('.reps-cell input[type="number"]');
  dropsetContainer.innerHTML = '';

  if (checkbox.checked) {
    dropsetContainer.style.display = '';
    singleWeight.style.display = 'none';
    const count = Math.max(1, parseInt(repsInput?.value) || 1);
    for (let i = 0; i < count; i++) {
      const w = document.createElement('input');
      w.type = 'number';
      w.min = '0';
      w.value = restoreValues[i] != null ? restoreValues[i] : (i === 0 && singleWeight.value ? singleWeight.value : 0);
      dropsetContainer.appendChild(w);
    }
  } else {
    dropsetContainer.style.display = 'none';
    dropsetContainer.innerHTML = '';
    singleWeight.style.display = '';
    if (restoreValues.length) singleWeight.value = restoreValues[0];
  }
}

function updateDropSetInputs(repsInput) {
  const row = repsInput.closest('tr');
  const dropsetCb = row.querySelector('.dropset-checkbox');
  if (!dropsetCb || !dropsetCb.checked) return;
  const container = row.querySelector('.dropset-inputs');
  const current = Array.from(container.querySelectorAll('input'));
  const newCount = Math.max(1, parseInt(repsInput.value) || 1);
  if (current.length < newCount) {
    const lastVal = current.length ? current[current.length - 1].value : 0;
    for (let i = current.length; i < newCount; i++) {
      const w = document.createElement('input');
      w.type = 'number';
      w.min = '0';
      w.value = lastVal || 0;
      container.appendChild(w);
    }
  } else if (current.length > newCount) {
    for (let i = current.length - 1; i >= newCount; i--) {
      container.removeChild(current[i]);
    }
  }
}

function removeRow(button) {
  button.closest('tr').remove();
}

function saveWorkout() {
  // Freeze all timers before capturing
  endWorkout();

  const table = document.getElementById("workoutTable");
  const rows = Array.from(table.rows).slice(1);
  if (!rows.length) {
    alert("Add at least one exercise!");
    return;
  }

  const exercises = rows.map(row => {
    const timeSecs = parseInt(row.querySelector(".time-display")?.dataset.seconds || "0");
    if (row.classList.contains("break-row")) {
      const input = row.querySelector('input');
      const planned = input ? (parseInt(input.value) || 0) : (parseInt(row.dataset.plannedDuration) || 0);
      return { type: "break", duration: planned, time: timeSecs };
    }
    const nameInput = row.querySelector('.exercise-cell input');
    const setsInput = row.querySelector('.sets-cell input');
    const repsInput = row.querySelector('.reps-cell input[type="number"]');
    const dropsetCheckbox = row.querySelector('.dropset-checkbox');
    const unitSelect = row.querySelector('.unit-select');
    const notesInput = row.querySelector('.notes-cell input');
    const slider = row.querySelector('.difficulty-slider');

    let weights = [];
    if (dropsetCheckbox.checked) {
      weights = Array.from(row.querySelectorAll('.dropset-inputs input')).map(i => i.value || 0);
    } else {
      const singleWeight = row.querySelector('.single-weight').value || 0;
      weights = [singleWeight];
    }

    return {
      type: "exercise",
      name: nameInput.value,
      sets: setsInput.value,
      reps: repsInput.value || 0,
      weights,
      unit: unitSelect.value,
      dropset: dropsetCheckbox.checked,
      difficulty: slider.value,
      notes: notesInput.value || "",
      time: timeSecs
    };
  });

  // Total time rules:
  // - If the workout actually started → use global timer if present; else fall back to sum of row timers.
  // - If never started → 0.
  let totalTime = 0;
  if (workoutStarted) {
    totalTime = (workoutSeconds && workoutSeconds > 0)
      ? workoutSeconds
      : exercises.reduce((s, ex) => s + (parseInt(ex.time) || 0), 0);
  }

  if (editIndex !== null) {
    workouts[editIndex].exercises = exercises;
    workouts[editIndex].date = new Date().toLocaleString();
    workouts[editIndex].totalTime = totalTime;
    editIndex = null;
    document.getElementById("cancelEditBtn").style.display = "none";
  } else {
    workouts.push({ date: new Date().toLocaleString(), exercises, totalTime });
  }

  localStorage.setItem("workouts", JSON.stringify(workouts));
  renderHistory();
  updateExerciseSelector();
  renderProgress();

  // Reset table back to header
  table.innerHTML = table.rows[0].outerHTML;

  // Reset Start button state
  const btn = document.getElementById("startWorkoutBtn");
  btn.textContent = "Start Workout";
  btn.dataset.active = "false";

  // Hide the total timer after saving
  document.getElementById("workoutTotalTimer").style.display = "none";

  // Reset session flags/timers
  workoutStarted = false;
  workoutSeconds = 0;
}


function editWorkout(index) {
  const table = document.getElementById("workoutTable");
  table.innerHTML = table.rows[0].outerHTML;
  const w = workouts[index];
  (w.exercises || []).forEach(ex => {
    if (ex.type === "break") addBreak(ex);
    else addExercise(ex);
  });
  editIndex = index;
  document.getElementById("cancelEditBtn").style.display = "inline-block";

  // Show saved total time when editing
  const timerDisplay = document.getElementById("workoutTotalTimer");
  timerDisplay.style.display = "block";
  timerDisplay.textContent = "Total Time: " + formatTime(w.totalTime || 0);
}


function deleteWorkout(index) {
  if (!confirm("Are you sure you want to delete this workout?")) return;
  workouts.splice(index, 1);
  localStorage.setItem("workouts", JSON.stringify(workouts));
  renderHistory();
  updateExerciseSelector();
  renderProgress();
}

function cancelEdit() {
  editIndex = null;
  document.getElementById("cancelEditBtn").style.display = "none";
  document.getElementById("workoutTable").innerHTML = document.getElementById("workoutTable").rows[0].outerHTML;

  document.getElementById("workoutTotalTimer").style.display = "none";
  workoutStarted = false;
}


// ===== History / Progress =====
function renderHistory() {
  const historyDiv = document.getElementById("history");
  historyDiv.innerHTML = "";

  workouts.slice().reverse().forEach((workout, i) => {
    const actualIndex = workouts.length - 1 - i;
    const div = document.createElement("div");
    div.className = "workout-entry";

    let rows = (workout.exercises || []).map(ex => {
      if (ex.type === "break") {
        return `
          <tr class="break-row">
            <td>${formatTime(ex.time || 0)}</td>
            <td colspan="4" style="text-align:center; font-style:italic;">
              Break: ${ex.duration || 0} sec
            </td>
          </tr>`;
      }
      const repsDisplay = `${ex.sets}x${ex.reps}`;
      const weightsDisplay = ex.dropset ? `${ex.weights.join(' → ')} ${ex.unit}` : `${ex.weights[0]} ${ex.unit}`;
      const dsTag = ex.dropset ? ' (dropset)' : '';
      const note = ex.notes || '';
      const difficultyDisplay = (ex.difficulty != null ? ex.difficulty : '—');
      return `
        <tr>
          <td>${formatTime(ex.time || 0)}</td>
          <td>${ex.name}</td>
          <td>${repsDisplay}</td>
          <td>${weightsDisplay}${dsTag}</td>
          <td>${difficultyDisplay}/10</td>
          <td>${note}</td>
        </tr>`;
    }).join("");

    div.innerHTML = `
      <strong>${workout.date}</strong><span>Total Time: ${formatTime(workout.totalTime || 0)}</span>
      <button onclick="editWorkout(${actualIndex})">Edit</button>
      <button onclick="deleteWorkout(${actualIndex})">Delete</button>
      <table class="history-table">
        <tr>
          <th>Time</th>
          <th>Exercise</th>
          <th>Sets x Reps</th>
          <th>Weight</th>
          <th>Difficulty</th>
          <th>Notes</th>
        </tr>
        ${rows}
      </table>
    `;
    historyDiv.appendChild(div);
  });
}

function updateExerciseSelector() {
  const select = document.getElementById("exerciseSelect");
  if (!select) return;
  const names = new Set();
  workouts.forEach(w => {
    (w.exercises || []).forEach(ex => {
      if (ex.type === "exercise" && ex.name && ex.name.trim()) names.add(ex.name.trim());
    });
  });
  const current = select.value || "__all";
  select.innerHTML = '';
  const allOpt = document.createElement('option');
  allOpt.value = "__all";
  allOpt.textContent = "All exercises";
  select.appendChild(allOpt);
  Array.from(names).sort().forEach(n => {
    const o = document.createElement('option');
    o.value = n;
    o.textContent = n;
    select.appendChild(o);
  });
  select.value = Array.from(select.querySelectorAll('option')).some(o => o.value === current) ? current : "__all";
}

function chartColors() {
  return settings.appearance === 'dark'
    ? { grid: '#555', tick: '#ccc', legend: '#ddd' }
    : { grid: '#ddd', tick: '#333', legend: '#111' };
}

function renderProgress() {
  updateExerciseSelector();
  const selected = document.getElementById("exerciseSelect")?.value || "__all";

  let labels = [];
  let difficultyData = [];
  let weightData = [];

  if (selected === "__all") {
    labels = workouts.map(w => w.date);
    difficultyData = workouts.map(w => {
      const exs = (w.exercises || []).filter(e => e.type !== "break");
      if (!exs.length) return 0;
      const total = exs.reduce((sum, ex) => sum + (parseFloat(ex.difficulty || 0)), 0);
      return total / exs.length;
    });
    weightData = workouts.map(w => {
      return (w.exercises || []).filter(e => e.type !== "break").reduce((sum, ex) => {
        const weightPerSet = (Array.isArray(ex.weights) ? ex.weights : [ex.weights]).reduce((a,b) => a + toDefaultUnit(b, ex.unit), 0);
        return sum + weightPerSet * parseInt(ex.sets || 1);
      }, 0);
    });
  } else {
    workouts.forEach(w => {
      const matches = (w.exercises || []).filter(ex => ex.type !== "break" && ex.name && ex.name.trim() === selected);
      if (!matches.length) return;
      labels.push(w.date);
      const avgDiff = matches.reduce((s, ex) => s + (parseFloat(ex.difficulty || 0)), 0) / matches.length;
      difficultyData.push(avgDiff);
      const totalW = matches.reduce((s, ex) => {
        const weightPerSet = (Array.isArray(ex.weights) ? ex.weights : [ex.weights]).reduce((a,b) => a + toDefaultUnit(b, ex.unit), 0);
        return s + weightPerSet * parseInt(ex.sets || 1);
      }, 0);
      weightData.push(totalW);
    });
  }

  if (!labels.length) {
    labels = ['No data'];
    difficultyData = [0];
    weightData = [0];
  }

  if (difficultyChart) difficultyChart.destroy();
  if (weightChart) weightChart.destroy();

  const colors = chartColors();

  const ctx1 = document.getElementById("difficultyChart").getContext("2d");
  difficultyChart = new Chart(ctx1, {
    type: "line",
    data: {
      labels: labels,
      datasets: [{
        label: selected === "__all" ? "Avg Difficulty (all exercises)" : `Avg Difficulty — ${selected}`,
        data: difficultyData,
        borderColor: "rgb(38, 115, 255)",
        backgroundColor: "rgba(38,115,255,0.1)",
        fill: true,
        tension: 0.2,
        pointRadius: 4
      }]
    },
    options: {
      responsive: true,
      scales: {
        x: { display: false, grid: { drawTicks: false, drawBorder: false } },
        y: { suggestedMin: 0, suggestedMax: 10, grid: { color: colors.grid }, ticks: { color: colors.tick } }
      },
      plugins: {
        legend: { labels: { color: colors.legend } },
        tooltip: { callbacks: { title: (ctx) => labels[ctx[0].dataIndex] } }
      }
    }
  });

  const ctx2 = document.getElementById("weightChart").getContext("2d");
  weightChart = new Chart(ctx2, {
    type: "line",
    data: {
      labels: labels,
      datasets: [{
        label: selected === "__all" ? `Total Weight Lifted (${settings.defaultUnit})` : `Total Weight — ${selected} (${settings.defaultUnit})`,
        data: weightData,
        borderColor: "rgb(34, 197, 94)",
        backgroundColor: "rgba(34,197,94,0.1)",
        fill: true,
        tension: 0.2,
        pointRadius: 4
      }]
    },
    options: {
      responsive: true,
      scales: {
        x: { display: false, grid: { drawTicks: false, drawBorder: false } },
        y: { grid: { color: colors.grid }, ticks: { color: colors.tick } }
      },
      plugins: {
        legend: { labels: { color: colors.legend } },
        tooltip: { callbacks: { title: (ctx) => labels[ctx[0].dataIndex] } }
      }
    }
  });
}

// Initial render
renderHistory();
updateExerciseSelector();
renderProgress();
