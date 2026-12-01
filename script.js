// Global variables
let currentMode = 'food'; // Default mode is food (meal photo) analysis
let conversationHistory = [];
let currentTheme = 'light';
let analysisData = null;
let isCameraOn = false;
let stream = null;
let chartInstance = null;
let userDashboardData = null;
let userHealthGoals = null;

// DOM elements
const video = document.getElementById('video');
const canvas = document.getElementById('canvas');
const captureBtn = document.getElementById('capture');
const retakeBtn = document.getElementById('retake');
const errorDiv = document.getElementById('error');
const loadingDiv = document.getElementById('loading');
const resultsDiv = document.getElementById('results');
const cameraPermissionDiv = document.getElementById('cameraPermission');
const requestPermissionBtn = document.getElementById('requestPermission');
const fileInput = document.getElementById('fileInput');
const toggleCameraBtn = document.getElementById('toggleCamera');
const cameraContainer = document.querySelector('.camera-container');
const tabButtons = document.querySelectorAll('.tab-button');
const tabContents = document.querySelectorAll('.tab-content');
const macroSection = document.getElementById('macronutrient-section');

// ============================================================
// AI — Gemini models via Arena, through our Vercel serverless proxy
// (api/gemini.js). The API key lives in the ARENA_API_KEY env var on
// Vercel — never in this repo or the browser bundle.
// Primary model: gemini-3.8-flash (cheapest best Gemini on Arena,
// verified live with a real food photo). Fallback: gemini-4-hydrogen.
// The proxy retries and falls through the model chain on 429/503
// (demand spikes); we also retry once client-side.
// ============================================================
const AI_PROXY_URL = '/api/gemini';

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// Never show a raw HTTP code or developer string to the user.
function friendlyAiError(err) {
  const m = (err && err.message) || '';
  if (/busy|429|503|unavailable/i.test(m)) return 'The AI is busy right now. Try again in a minute — or search the food database instead.';
  if (/HTTP|timed out|timeout/i.test(m)) return 'That took too long — check your connection and try again.';
  if (/pars|unreadable|did not contain/i.test(m)) return "That photo didn't give a clear result. Try a closer, brighter photo, or type what you ate.";
  return "That didn't work — check your connection and try again, or type what you ate instead.";
}

// Convert OpenAI-style messages (system/user/assistant, text + image_url
// content parts) into Gemini generateContent format.
function toGeminiRequest(messages, opts) {
  let systemText = '';
  const contents = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      if (typeof msg.content === 'string') {
        systemText += (systemText ? '\n' : '') + msg.content;
      }
      continue;
    }
    const role = msg.role === 'assistant' ? 'model' : 'user';
    const parts = [];
    if (typeof msg.content === 'string') {
      parts.push({ text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === 'text' && part.text) parts.push({ text: part.text });
        if (part.type === 'image_url' && part.image_url && part.image_url.url) {
          const m = part.image_url.url.match(/^data:(image\/[a-zA-Z+.]+);base64,(.+)$/);
          if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
        }
      }
    }
    if (parts.length) contents.push({ role, parts });
  }
  const body = {
    contents,
    generationConfig: {
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      maxOutputTokens: opts.max_tokens || 8192
    }
  };
  if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
  return body;
}

async function aiChat(messages, opts = {}) {
  const body = toGeminiRequest(messages, opts);
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (opts.signal?.aborted) throw new DOMException('Cancelled','AbortError');
    if (attempt > 0) await sleepMs(4000);
    let res;
    try {
      res = await window.cb.fetchWithTimeout(AI_PROXY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
        signal: opts.signal
      }, 55000);
    } catch (netErr) {
      if (netErr.name === 'AbortError') throw netErr;
      lastErr = netErr;
      continue;
    }
    if (res.status === 429 || res.status === 503) {
      lastErr = new Error('busy'); // proxy exhausted model chain -> retry once
      continue;
    }
    if (!res.ok) {
      if (res.status === 429 || res.status === 503) throw new Error('The AI service is busy right now (high demand). Please try again in a minute.');
      throw new Error('The AI service could not finish that request. Please try again.');
    }
    const data = await res.json();
    const parts = data && data.candidates && data.candidates[0] &&
      data.candidates[0].content && data.candidates[0].content.parts;
    const content = parts ? parts.map((p) => p.text || '').join('') : '';
    if (content) return content;
    lastErr = new Error('empty response');
  }
  throw lastErr && lastErr.message === 'busy'
    ? new Error('The AI service is busy right now (high demand). Please try again in a minute.')
    : new Error('AI service error: ' + (lastErr && lastErr.message ? lastErr.message : 'unknown'));
}

// Downscale huge camera photos before upload (keeps requests fast + cheap)
function shrinkBase64Image(base64, maxDim = 1400, quality = 0.85) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      if (!width || !height || (width <= maxDim && height <= maxDim)) return resolve(base64);
      const scale = maxDim / Math.max(width, height);
      const c = document.createElement('canvas');
      c.width = Math.round(width * scale);
      c.height = Math.round(height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', quality).split(',')[1]);
    };
    img.onerror = () => resolve(base64);
    img.src = 'data:image/jpeg;base64,' + base64;
  });
}

// ============================================================
// Personalized health advice (health profile + keyless AI)
// ============================================================
function buildHealthSummary(h) {
  const facts = [];
  if (h.age) facts.push(`Age: ${h.age}`);
  if (h.sex) facts.push(`Sex: ${h.sex}`);
  if (h.heightCm) facts.push(`Height: ${h.heightCm} cm`);
  if (h.weightKg) facts.push(`Weight: ${h.weightKg} kg`);
  if (h.activity) facts.push(`Activity level: ${h.activity}`);
  if (h.goal) facts.push(`Primary goal: ${h.goal}`);
  if (h.dietary) facts.push(`Dietary preferences/restrictions: ${h.dietary}`);
  if (h.conditions) facts.push(`Health conditions: ${h.conditions}`);
  return facts;
}

function renderAdviceText(text) {
  const esc = text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/^\s*[-*]\s+/gm, '\u2022 ')
    .replace(/\n/g, '<br>');
}

async function handleHealthAdvice() {
  const adviceModal = document.getElementById('advice-modal');
  const adviceContent = document.getElementById('advice-content');
  if (!adviceModal || !adviceContent) return;

  // Save the latest form values, then generate advice from them
  const health = window.auth.readHealthForm ? window.auth.readHealthForm()
    : (window.auth.getHealth ? window.auth.getHealth() : {});
  if (window.auth.updateProfile) {
    await window.auth.updateProfile({ health });
  }

  const facts = buildHealthSummary(health);
  adviceModal.style.display = 'block';
  if (facts.length === 0) {
    adviceContent.innerHTML = '<p>Please fill in a few health details first (age, goal, or conditions), then try again.</p>';
    return;
  }

  adviceContent.innerHTML = '<div class="advice-loading"><div class="spinner"></div><p>Creating your personalized advice...</p></div>';

  const prompt = `You are CalcuBite AI, a friendly, evidence-based nutrition and wellness coach.
Here is the user's health profile:
${facts.join('\n')}

Write personalized, practical nutrition and lifestyle advice for this person. Include:
1. A short overall assessment (include BMI if height and weight are provided).
2. What to eat more of and what to limit, tailored to their goal, activity level, and any conditions.
3. Three to five concrete, realistic daily habits they can start now.
4. One important safety note if they listed a medical condition.

Keep it warm, clear, and scannable with short sections and bullet points. Use **bold** for key points. Do not diagnose; remind them to consult a professional for medical conditions.`;

  try {
    const advice = await aiChat(
      [
        { role: 'system', content: 'You are a supportive, evidence-based nutrition coach.' },
        { role: 'user', content: prompt }
      ],
      { temperature: 0.6, max_tokens: 900 }
    );
    adviceContent.innerHTML = advice
      ? `<div class="advice-text">${renderAdviceText(advice)}</div>`
      : '<p>Sorry, I could not generate advice right now. Please try again.</p>';
    if (window.store && window.store.trackStat) window.store.trackStat('advice');
  } catch (err) {
    adviceContent.innerHTML = '<p>Could not reach the AI service. Please check your connection and try again.</p>';
  }
}

// Mode toggle functionality
document.getElementById('labelMode').addEventListener('click', () => {
  currentMode = 'label';
  document.getElementById('labelMode').classList.add('active');
  document.getElementById('foodMode').classList.remove('active');
  document.getElementById('gymMode').classList.remove('active');
  
  // Toggle macronutrient chart visibility based on mode
  if (macroSection) {
    macroSection.style.display = 'none';
  }
});

document.getElementById('foodMode').addEventListener('click', () => {
  currentMode = 'food';
  document.getElementById('foodMode').classList.add('active');
  document.getElementById('labelMode').classList.remove('active');
  document.getElementById('gymMode').classList.remove('active');
  
  // Toggle macronutrient chart visibility based on mode
  if (macroSection) {
    macroSection.style.display = 'block';
  }
});

document.getElementById('gymMode').addEventListener('click', () => {
  currentMode = 'gym';
  document.getElementById('gymMode').classList.add('active');
  document.getElementById('labelMode').classList.remove('active');
  document.getElementById('foodMode').classList.remove('active');
  
  // Toggle macronutrient chart visibility based on mode
  if (macroSection) {
    macroSection.style.display = 'block';
  }
});

// Tab functionality
tabButtons.forEach(button => {
  button.addEventListener('click', () => {
    // Deactivate all tabs
    tabButtons.forEach(btn => btn.classList.remove('active'));
    tabContents.forEach(content => content.classList.remove('active'));
    
    // Activate clicked tab
    button.classList.add('active');
    const tabId = `${button.dataset.tab}-tab`;
    document.getElementById(tabId).classList.add('active');
  });
});

// Camera initialization
async function initCamera() {
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is unavailable. Upload a photo instead.');
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'environment',
        width: { ideal: 1280 },
        height: { ideal: 720 }
      }
    });
    video.srcObject = stream;
    captureBtn.style.display = 'block';
    retakeBtn.style.display = 'none';
    cameraPermissionDiv.style.display = 'none';
    errorDiv.style.display = 'none';
    video.style.display = 'block';
    canvas.style.display = 'none';
    isCameraOn = true;
    toggleCameraBtn.innerHTML = '<i class="fas fa-camera-slash"></i><span>Turn Off Camera</span>';
    return true;
  } catch (err) {
    isCameraOn = false;
    stream = null;
    toggleCameraBtn.innerHTML = '<i class="fas fa-camera"></i><span>Turn On Camera</span>';
    captureBtn.style.display = 'none';
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      cameraPermissionDiv.style.display = 'block';
      errorDiv.style.display = 'block';
      errorDiv.textContent = 'Camera access was denied. Please enable camera permissions to use this feature.';
    } else {
      errorDiv.style.display = 'block';
      errorDiv.textContent = 'Error accessing camera: ' + err.message;
    }
    video.style.display = 'none';
    return false;
  }
}

// Toggle camera
toggleCameraBtn.addEventListener('click', async () => {
  if (!isCameraOn) {
    cameraContainer.style.display = 'block';
    await initCamera();
  } else {
    if (typeof stopBarcodeScan === 'function') stopBarcodeScan();
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
    }
    video.srcObject = null;
    cameraContainer.style.display = 'none';
    isCameraOn = false;
    toggleCameraBtn.innerHTML = '<i class="fas fa-camera"></i><span>Turn On Camera</span>';
  }
});

// Camera permission request
requestPermissionBtn.addEventListener('click', async () => {
  try {
    await initCamera();
  } catch (err) {
    errorDiv.style.display = 'block';
    errorDiv.textContent = 'Could not request camera permission: ' + err.message;
  }
});

// Capture photo
captureBtn.addEventListener('click', async () => {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) { window.cbToast?.('Wait for the camera preview before taking a photo.'); return; }
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.drawImage(video, 0, 0, width, height);
  video.style.display = 'none';
  canvas.style.display = 'block';
  captureBtn.style.display = 'none';
  retakeBtn.style.display = 'block';
  
  try {
    const imageData = canvas.toDataURL('image/jpeg');
    const base64Image = imageData.split(',')[1];
    loadingDiv.style.display = 'block';
    await analyzeImage(base64Image);
  } catch (err) {
    if (err.name === 'AbortError') return;
    errorDiv.style.display = 'block';
    errorDiv.textContent = friendlyAiError(err);
    loadingDiv.style.display = 'none';
  }
});

// Retake photo
retakeBtn.addEventListener('click', () => {
  if (!isCameraOn) { cameraContainer.style.display = 'none'; canvas.style.display = 'none'; return; }
  video.style.display = 'block';
  canvas.style.display = 'none';
  captureBtn.style.display = 'block';
  retakeBtn.style.display = 'none';
  resultsDiv.style.display = 'none';
  loadingDiv.style.display = 'none';
  errorDiv.style.display = 'none';
});

// File upload
fileInput.addEventListener('change', async e => {
  const file = e.target.files[0];
  if (file) {
    if (!/^image\//.test(file.type) || file.size > 15 * 1024 * 1024) {
      errorDiv.style.display = 'block'; errorDiv.textContent = 'Choose an image smaller than 15 MB.'; fileInput.value = ''; return;
    }
    const reader = new FileReader();
    reader.onload = async event => {
      if (typeof stopBarcodeScan === 'function') stopBarcodeScan();
      if (isCameraOn) {
        // Stop camera if it's on
        if (stream) {
          stream.getTracks().forEach(track => track.stop());
        }
        isCameraOn = false;
        toggleCameraBtn.innerHTML = '<i class="fas fa-camera"></i><span>Turn On Camera</span>';
      }
      
      cameraContainer.style.display = 'block';
      video.style.display = 'none';
      canvas.style.display = 'block';
      
      const img = new Image();
      img.onload = async () => {
        const scale = Math.min(1,1400/Math.max(img.width,img.height));
        canvas.width = Math.round(img.width*scale);
        canvas.height = Math.round(img.height*scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0,canvas.width,canvas.height);
        captureBtn.style.display = 'none'; retakeBtn.style.display = 'block';
        
        try {
          const imageData = canvas.toDataURL('image/jpeg');
          const base64Image = imageData.split(',')[1];
          loadingDiv.style.display = 'block';
          await analyzeImage(base64Image);
        } catch (err) {
          errorDiv.style.display = 'block';
          errorDiv.textContent = friendlyAiError(err);
          loadingDiv.style.display = 'none';
        }
      };
      img.onerror = () => { errorDiv.style.display = 'block'; errorDiv.textContent = 'This photo could not be opened. Try a JPG or PNG image.'; };
      img.src = event.target.result;
    };
    reader.onerror = () => { errorDiv.style.display = 'block'; errorDiv.textContent = 'The file could not be read. Please select it again.'; };
    reader.readAsDataURL(file);
    fileInput.value = '';
  }
});

// Log scan to cloud history (MantleDB via window.store)
async function logScan(scanType, scanData) {
  if (!window.auth.currentUser()) return;

  try {
    window.store.addScan({
      scan_type: scanType,
      scan_data: {
        rating: scanData.rating ?? null,
        timestamp: new Date().toISOString(),
        items: scanData.items || [],
        product_name: scanData.product_name || '',
        source: scanData.source || 'ai'
      }
    });
    window.store.trackStat('scans');
  } catch (error) {
    console.error('Error logging scan:', error);
  }
}

// Analyze image with AI
async function analyzeImage(base64Image) {
  const task = window.cb.beginTask('Analyzing your photo...');
  if (!task) return;
  try {
  let systemPrompt;
  
  let goalContext = '';
  // Personalize with the user's health profile (if they filled it in)
  const healthProfile = window.auth.getHealth ? window.auth.getHealth() : {};
  const healthFacts = buildHealthSummary(healthProfile);
  if (healthFacts.length > 0) {
    goalContext += 'The user has provided this health profile - tailor your analysis to them:\n' + healthFacts.join('\n') + '\n\n';
  }
  if (userHealthGoals && userHealthGoals.length > 0) {
    goalContext += 'The user has the following health goals:\n';
    userHealthGoals.forEach(goal => {
      goalContext += `- ${goal.type}: ${goal.target} (Timeline: ${goal.timeline})\n`;
    });
    goalContext += '\nPlease consider these goals in your analysis and provide specific advice related to them.\n\n';
  }
  
  if (currentMode === 'label') {
    systemPrompt = `You are an advanced nutrition and food safety expert. ${goalContext}Analyze the ingredients list and provide:
1. A health rating from 1-10
2. A detailed breakdown of concerning ingredients with specific health impacts
3. Comprehensive health insights and recommendations
4. Alternative suggestions for healthier options
5. Long-term health implications
6. Nutrition breakdown estimates with percentages of daily values

Your response MUST be valid JSON with this structure:
{
  "rating": number,
  "ratingExplanation": string,
  "ingredients": {
    "concerning": [
      {
        "name": string,
        "risk": "high" | "medium" | "low",
        "impact": string,
        "whyAvoid": string,
        "scientificEvidence": string
      }
    ],
    "safe": [string]
  },
  "insights": [
    {
      "category": string,
      "details": string,
      "recommendation": string,
      "evidence": string
    }
  ],
  "healthImplications": {
    "shortTerm": [string],
    "longTerm": [string]
  },
  "alternatives": [
    {
      "name": string,
      "benefits": string,
      "whereToFind": string
    }
  ],
  "nutritionEstimate": {
    "calories": string,
    "sugar": string,
    "sodium": string,
    "artificialContent": string,
    "preservatives": string,
    "transFat": string,
    "dailyValuePercentages": {
      "sugar": number,
      "sodium": number,
      "fat": number
    }
  }${userHealthGoals && userHealthGoals.length > 0 ? `,
  "goalAlignment": [
    {
      "goalType": string,
      "alignment": "good" | "neutral" | "poor",
      "recommendation": string
    }
  ]` : ''}
}`;
  } else if (currentMode === 'food') {
    systemPrompt = `You are an advanced nutrition and food science expert. ${goalContext}Analyze the food in this image and provide:
1. A health rating from 1-10
2. Identification of the food items visible
3. Estimated nutritional profile and caloric content
4. Potential health benefits and concerns
5. Dietary considerations (e.g., good for keto, vegan, etc.)
6. Healthier preparation suggestions if applicable
7. Scientific evidence and nutritional data sources

Your response MUST be valid JSON with this structure:
{
  "rating": number,
  "ratingExplanation": string,
  "foodIdentification": {
    "mainItems": [string],
    "ingredients": [string],
    "estimatedCuisine": string,
    "mealType": string
  },
  "ingredients": {
    "concerning": [
      {
        "name": string,
        "risk": "high" | "medium" | "low",
        "impact": string,
        "whyAvoid": string,
        "scientificEvidence": string
      }
    ],
    "beneficial": [
      {
        "name": string,
        "benefits": string,
        "nutrientsProvided": [string]
      }
    ]
  },
  "insights": [
    {
      "category": string,
      "details": string,
      "recommendation": string,
      "evidence": string
    }
  ],
  "healthImplications": {
    "shortTerm": [string],
    "longTerm": [string]
  },
  "alternatives": [
    {
      "name": string,
      "benefits": string,
      "preparation": string
    }
  ],
  "nutritionEstimate": {
    "calories": string,
    "protein": string,
    "carbs": string,
    "fat": string,
    "fiber": string,
    "vitamins": [string],
    "minerals": [string],
    "macroRatio": {
      "protein": number,
      "carbs": number,
      "fat": number
    }
  },
  "dietaryConsiderations": [string],
  "preparationTips": [string]
}${userHealthGoals && userHealthGoals.length > 0 ? `,
  "goalAlignment": [
    {
      "goalType": string,
      "alignment": "good" | "neutral" | "poor",
      "recommendation": string
    }
  ]` : ''}
}`;
  } else if (currentMode === 'gym') {
    systemPrompt = `You are an advanced sports nutrition and fitness expert. ${goalContext}Analyze the food in this image from a workout and fitness perspective:
1. A fitness rating from 1-10
2. Identification of the food items visible
3. Pre-workout and post-workout suitability assessment
4. Protein quality and quantity analysis
5. Energy provision for different workout types
6. Recovery potential and muscle-building properties
7. Scientific evidence and nutritional data for athletes

Your response MUST be valid JSON with this structure:
{
  "rating": number,
  "ratingExplanation": string,
  "foodIdentification": {
    "mainItems": [string],
    "ingredients": [string],
    "estimatedCuisine": string,
    "mealType": string
  },
  "workoutSuitability": {
    "preWorkout": {
      "rating": number,
      "timing": string,
      "benefits": [string],
      "concerns": [string]
    },
    "postWorkout": {
      "rating": number,
      "timing": string,
      "benefits": [string],
      "concerns": [string]
    },
    "bestFor": [string]
  },
  "proteinAnalysis": {
    "quantity": string,
    "quality": string,
    "aminoAcids": {
      "bcaa": string,
      "leucine": string,
      "complete": boolean
    },
    "absorptionRate": string
  },
  "energyProvision": {
    "glycemicLoad": string,
    "energyRelease": string,
    "enduranceSupport": number,
    "strengthSupport": number,
    "hiitSupport": number
  },
  "nutritionEstimate": {
    "calories": string,
    "protein": string,
    "carbs": string,
    "fat": string,
    "fiber": string,
    "electrolytes": [string],
    "macroRatio": {
      "protein": number,
      "carbs": number,
      "fat": number
    }
  },
  "recoveryPotential": {
    "rating": number,
    "inflammationReduction": string,
    "glycogenReplenishment": string,
    "muscleRepair": string
  },
  "fitnessConsiderations": [string],
  "supplementSuggestions": [string]
}${userHealthGoals && userHealthGoals.length > 0 ? `,
  "goalAlignment": [
    {
      "goalType": string,
      "alignment": "good" | "neutral" | "poor",
      "recommendation": string
    }
  ]` : ''}
}`;
  }

  const userPrompt = currentMode === 'label' ? 
    "Analyze this food label and provide detailed insights:" : 
    (currentMode === 'food' ? 
      "Analyze this food image and provide detailed nutritional insights:" :
      "Analyze this food image from a fitness and workout perspective:");
  
  // Gemini call (free tier) — image analysis
  let aiContent;
  try {
    const compactImage = await shrinkBase64Image(base64Image);
    aiContent = await aiChat([
      {
        role: "system",
        content: systemPrompt
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: userPrompt
          },
          {
            type: "image_url",
            image_url: { url: `data:image/jpeg;base64,${compactImage}` }
          }
        ]
      }
    ], { signal:task.controller.signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error('AI service error: ' + (err.message || err));
  }

  if (typeof aiContent === 'string') {
    // Strip markdown code fences some models wrap JSON in
    aiContent = aiContent.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  const data = { content: aiContent };
  
  try {
    if (data && data.content) {
      // Try parsing as JSON if content is a string
      if (typeof data.content === 'string') {
        analysisData = window.cb.parseAnalysis(data.content);
      } else if (typeof data.content === 'object') {
        // If content is already an object
        analysisData = data.content;
      }
    } else if (data && typeof data === 'object') {
      // If the data itself is the result object
      analysisData = data;
    } else {
      throw new Error('Invalid response format from API');
    }
  } catch (parseError) {
    console.error('Error parsing JSON:', parseError);
    throw new Error('Error parsing response: ' + parseError.message);
  }
  
  // Store actual analysis data rating from API response
  if (task.controller.signal.aborted) return;

  // Display the results
  displayResults(analysisData);
  // Keep the scanned photo for the share card (never stored in localStorage).
  if (analysisData) {
    try { analysisData.photoDataUrl = document.getElementById('canvas')?.toDataURL('image/jpeg'); } catch (_) { /* no photo kept */ }
  }
  loadingDiv.style.display = 'none';

  // AI result: clear any stale verified-product banner, enable diary add
  window.lastProductMeta = analysisData.productMeta || null;
  if (typeof renderProductBanner === 'function') renderProductBanner(analysisData.productMeta || null);
  if (window.diary) window.diary.updateAddButton();
  
  } finally { window.cb.finishTask(task); }
}

// Macro bars, or an honest "Not provided" when the AI gave no split.
// Never invent a default split (the old code used 25/50/25 for every food).
function macroBarsHtml(mr, nutrition) {
  if (!mr) return '<div class="nutrition-item"><small>Macro split</small><div class="nutrition-value">Not provided</div><small>The AI did not report a macro split for this estimate.</small></div>';
  const item = (label, key, color) => '<div class="nutrition-item"><small>' + label + '</small><div class="nutrition-value">' + (nutrition[key] || 'N/A') + '</div><div class="progress-bar"><div class="progress" style="width: ' + (mr[key] || 0) + '%; background-color: ' + color + ';"></div></div><small>' + (mr[key] || 0) + '% of calories</small></div>';
  return item('Protein', 'protein', 'var(--primary)') + item('Carbs', 'carbs', 'var(--secondary)') + item('Fat', 'fat', 'var(--warning)');
}

// Display results function - updated to handle gym mode
function displayResults(data) {
  const original = data;
  window.lastProductMeta = original.productMeta || null;
  if (typeof renderProductBanner === 'function') renderProductBanner(original.productMeta || null);
  data = window.cb.safeAnalysis(data);
  loadingDiv.style.display = 'none';
  resultsDiv.style.display = 'block';
  errorDiv.style.display = 'none';
  
  // Health Score with more visual elements
  const healthScoreEl = document.getElementById('healthScore');
  const rating = data.rating || 'N/A';
  let ratingColor = rating >= 7 ? 'var(--success)' : (rating >= 4 ? 'var(--warning)' : 'var(--danger)');
  let ratingIcon = rating >= 7 ? 'thumbs-up' : (rating >= 4 ? 'meh' : 'thumbs-down');
  let scoreTitle = currentMode === 'gym' ? 'Fitness Score' : 'Health Score';
  
  healthScoreEl.innerHTML = `
    <h3><i class="fas fa-star"></i> Overall ${scoreTitle}</h3>
    <div class="health-score-container">
      <div class="rating-circle" style="--rating: ${rating};">
        <span style="color: ${ratingColor};">${rating}</span>
      </div>
      <div class="rating-explanation">
        <div style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem;">
          <i class="fas fa-${ratingIcon}" style="color: ${ratingColor};"></i>
          <span style="font-weight: 600; color: ${ratingColor};">
            ${rating === 'N/A' ? 'Score unavailable' : rating >= 7 ? 'Higher app score' : (rating >= 4 ? 'Middle app score' : 'Lower app score')}
          </span>
        </div>
        <p>${data.ratingExplanation || 'No explanation was provided.'}</p><small>App estimate, not a medical assessment.</small>
      </div>
    </div>
  `;
  
  // Nutrition Breakdown - handle all modes
  const nutritionBreakdownEl = document.getElementById('nutritionBreakdown');
  const nutrition = data.nutritionEstimate || {};
  
  if (currentMode === 'label') {
    const sugarPercent = window.cb.number(nutrition.dailyValuePercentages?.sugar);
    const sodiumPercent = window.cb.number(nutrition.dailyValuePercentages?.sodium);
    const fatPercent = window.cb.number(nutrition.dailyValuePercentages?.fat);
    
    nutritionBreakdownEl.innerHTML = `
      <div class="nutrition-item">
        <small>Calories</small>
        <div class="nutrition-value">${nutrition.calories || 'N/A'}</div>
      </div>
      <div class="nutrition-item">
        <small>Sugar</small>
        <div class="nutrition-value">${nutrition.sugar || 'N/A'}</div>
        <div class="progress-bar">
          <div class="progress" style="width: ${Math.min(100,sugarPercent || 0)}%; 
            background-color: ${sugarPercent > 70 ? 'var(--danger)' : sugarPercent > 30 ? 'var(--warning)' : 'var(--success)'}">
          </div>
        </div>
        <small>${sugarPercent === null ? 'Daily value not provided' : sugarPercent + '% of daily value'}</small>
      </div>
      <div class="nutrition-item">
        <small>Sodium</small>
        <div class="nutrition-value">${nutrition.sodium || 'N/A'}</div>
        <div class="progress-bar">
          <div class="progress" style="width: ${Math.min(100,sodiumPercent || 0)}%; 
            background-color: ${sodiumPercent > 70 ? 'var(--danger)' : sodiumPercent > 30 ? 'var(--warning)' : 'var(--success)'}">
          </div>
        </div>
        <small>${sodiumPercent === null ? 'Daily value not provided' : sodiumPercent + '% of daily value'}</small>
      </div>
      <div class="nutrition-item">
        <small>Artificial Content</small>
        <div class="nutrition-value">${nutrition.artificialContent || 'N/A'}</div>
      </div>
      ${nutrition.preservatives ? `
      <div class="nutrition-item">
        <small>Preservatives</small>
        <div class="nutrition-value">${nutrition.preservatives}</div>
      </div>
      ` : ''}
      ${nutrition.transFat ? `
      <div class="nutrition-item">
        <small>Trans Fat</small>
        <div class="nutrition-value">${nutrition.transFat}</div>
        <div class="progress-bar">
          <div class="progress" style="width: ${Math.min(100, fatPercent || 0)}%; 
            background-color: ${fatPercent > 70 ? 'var(--danger)' : fatPercent > 30 ? 'var(--warning)' : 'var(--success)'}">
          </div>
        </div>
        <small>${fatPercent === null ? 'Daily value not provided' : fatPercent + '% of daily value'}</small>
      </div>
      ` : ''}
    `;
  } else if (currentMode === 'food') {
    // For food mode, show macronutrient ratio
    const macroRatio = nutrition.macroRatio || null;
    
    nutritionBreakdownEl.innerHTML = `
      <div class="nutrition-item">
        <small>Calories</small>
        <div class="nutrition-value">${nutrition.calories || 'N/A'}</div>
      </div>
      ${macroBarsHtml(macroRatio, nutrition)}
    `;
    
    // Add vitamins and minerals if available
    if (nutrition.vitamins && nutrition.vitamins.length > 0) {
      nutritionBreakdownEl.innerHTML += `
        <div class="nutrition-item" style="grid-column: span 2;">
          <small>Vitamins</small>
          <div class="nutrition-tags">
            ${nutrition.vitamins.map(v => `<span class="nutrition-tag">${v}</span>`).join('')}
          </div>
        </div>
      `;
    }
    
    if (nutrition.minerals && nutrition.minerals.length > 0) {
      nutritionBreakdownEl.innerHTML += `
        <div class="nutrition-item" style="grid-column: span 2;">
          <small>Minerals</small>
          <div class="nutrition-tags">
            ${nutrition.minerals.map(m => `<span class="nutrition-tag">${m}</span>`).join('')}
          </div>
        </div>
      `;
    }
  } else if (currentMode === 'gym') {
    // For gym mode, show macronutrient ratio with workout emphasis
    const macroRatio = nutrition.macroRatio || null;
    
    nutritionBreakdownEl.innerHTML = `
      <div class="nutrition-item">
        <small>Calories</small>
        <div class="nutrition-value">${nutrition.calories || 'N/A'}</div>
      </div>
      ${macroBarsHtml(macroRatio, nutrition)}
    `;
    
    // Add electrolytes if available
    if (nutrition.electrolytes && nutrition.electrolytes.length > 0) {
      nutritionBreakdownEl.innerHTML += `
        <div class="nutrition-item" style="grid-column: span 2;">
          <small>Electrolytes</small>
          <div class="nutrition-tags">
            ${nutrition.electrolytes.map(e => `<span class="nutrition-tag">${e}</span>`).join('')}
          </div>
        </div>
      `;
    }
  }
  
  // Update the macronutrient section visibility based on the current mode
  if (macroSection) {
    macroSection.style.display = currentMode !== 'label' ? 'block' : 'none';
  }
  
  // Ingredients Analysis - handle all modes
  const ingredientsDiv = document.getElementById('ingredients');
  
  if (currentMode === 'label') {
    if (data.ingredients?.concerning) {
      ingredientsDiv.innerHTML = `
        <div class="ingredients-warning">
          ${data.ingredients.concerning.map(ing => `
            <div class="ingredient-card ${ing.risk}-risk">
              <div class="ingredient-header">
                <i class="fas fa-${ing.risk === 'high' ? 'exclamation-triangle' : ing.risk === 'medium' ? 'exclamation-circle' : 'info-circle'}"
                   style="color: ${ing.risk === 'high' ? 'var(--danger)' : ing.risk === 'medium' ? 'var(--warning)' : 'var(--primary)'}">
                </i>
                <h4>${ing.name}</h4>
                <span class="status-badge badge-${ing.risk === 'high' ? 'danger' : ing.risk === 'medium' ? 'warning' : 'primary'}">
                  ${ing.risk.toUpperCase()} RISK
                </span>
              </div>
              <div class="ingredient-details">
                <p><strong>Health Impact:</strong> ${ing.impact}</p>
                <p><strong>Why Avoid:</strong> ${ing.whyAvoid}</p>
              </div>
            </div>
          `).join('')}
        </div>
        ${data.ingredients.safe?.length > 0 ? `
          <div class="safe-ingredients">
            <h4><i class="fas fa-check-circle" style="color: var(--success);"></i> Safe Ingredients</h4>
            <p>${data.ingredients.safe.join(', ')}</p>
          </div>
        ` : ''}
      `;
    } else {
      ingredientsDiv.innerHTML = '<p>No ingredient information available</p>';
    }
  } else if (currentMode === 'food') {
    // Food mode - show food identification and beneficial ingredients
    const foodItems = data.foodIdentification?.mainItems || [];
    const ingredientsList = data.foodIdentification?.ingredients || [];
    
    ingredientsDiv.innerHTML = `
      <div class="food-identification">
        <h4><i class="fas fa-utensils" style="color: var(--primary);"></i> Food Identified</h4>
        <p>${foodItems.join(', ') || 'No food items identified'}</p>
        
        ${ingredientsList.length > 0 ? `
          <h4><i class="fas fa-list" style="color: var(--primary);"></i> Estimated Ingredients</h4>
          <p>${ingredientsList.join(', ')}</p>
        ` : ''}
      </div>
      
      ${data.ingredients?.concerning ? `
        <div class="ingredients-warning">
          <h4><i class="fas fa-exclamation-circle" style="color: var(--warning);"></i> Health Concerns</h4>
          ${data.ingredients.concerning.map(ing => `
            <div class="ingredient-card ${ing.risk}-risk">
              <div class="ingredient-header">
                <i class="fas fa-${ing.risk === 'high' ? 'exclamation-triangle' : ing.risk === 'medium' ? 'exclamation-circle' : 'info-circle'}"
                   style="color: ${ing.risk === 'high' ? 'var(--danger)' : ing.risk === 'medium' ? 'var(--warning)' : 'var(--primary)'}">
                </i>
                <h4>${ing.name}</h4>
                <span class="status-badge badge-${ing.risk === 'high' ? 'danger' : ing.risk === 'medium' ? 'warning' : 'primary'}">
                  ${ing.risk.toUpperCase()} RISK
                </span>
              </div>
              <div class="ingredient-details">
                <p><strong>Health Impact:</strong> ${ing.impact}</p>
                <p><strong>Why Be Cautious:</strong> ${ing.whyAvoid}</p>
              </div>
            </div>
          `).join('')}
        </div>
      ` : ''}
      
      ${data.ingredients?.beneficial?.length > 0 ? `
        <div class="beneficial-ingredients">
          <h4><i class="fas fa-heart" style="color: var(--success);"></i> Beneficial Components</h4>
          ${data.ingredients.beneficial.map(ing => `
            <div class="ingredient-card" style="border-left: 4px solid var(--success);">
              <div class="ingredient-header">
                <i class="fas fa-plus-circle" style="color: var(--success);"></i>
                <h4>${ing.name}</h4>
              </div>
              <div class="ingredient-details">
                <p><strong>Benefits:</strong> ${ing.benefits}</p>
              </div>
            </div>
          `).join('')}
        </div>
      ` : ''}
      
      ${data.dietaryConsiderations?.length > 0 ? `
        <div class="dietary-considerations">
          <h4><i class="fas fa-clipboard-list" style="color: var(--primary);"></i> Dietary Considerations</h4>
          <ul class="implication-list">
            ${data.dietaryConsiderations.map(item => `
              <li>
                <i class="fas fa-check-circle" style="color: var(--success);"></i>
                <span>${item}</span>
              </li>
            `).join('')}
          </ul>
        </div>
      ` : ''}
    `;
  } else if (currentMode === 'gym') {
    // Gym mode - show workout suitability and protein analysis
    const foodItems = data.foodIdentification?.mainItems || [];
    const workoutSuitability = data.workoutSuitability || {};
    const proteinAnalysis = data.proteinAnalysis || {};
    
    ingredientsDiv.innerHTML = `
      <div class="food-identification">
        <h4><i class="fas fa-utensils" style="color: var(--primary);"></i> Food Identified</h4>
        <p>${foodItems.join(', ') || 'No food items identified'}</p>
      </div>
      
      <div class="workout-suitability">
        <h4><i class="fas fa-dumbbell" style="color: var(--primary);"></i> Workout Suitability</h4>
        
        <div class="suitability-grid">
          <div class="suitability-card">
            <div class="suitability-header">
              <h5>Pre-Workout</h5>
              <span class="fitness-score">${workoutSuitability.preWorkout?.rating || 'N/A'}/10</span>
            </div>
            <p><strong>Best Timing:</strong> ${workoutSuitability.preWorkout?.timing || 'N/A'}</p>
            <div class="suitability-lists">
              <div class="benefits-list">
                <h6><i class="fas fa-check-circle" style="color: var(--success);"></i> Benefits</h6>
                <ul>
                  ${workoutSuitability.preWorkout?.benefits?.map(b => `<li>${b}</li>`).join('') || '<li>No data available</li>'}
                </ul>
              </div>
              <div class="concerns-list">
                <h6><i class="fas fa-exclamation-circle" style="color: var(--warning);"></i> Concerns</h6>
                <ul>
                  ${workoutSuitability.preWorkout?.concerns?.map(c => `<li>${c}</li>`).join('') || '<li>No data available</li>'}
                </ul>
              </div>
            </div>
          </div>
          
          <div class="suitability-card">
            <div class="suitability-header">
              <h5>Post-Workout</h5>
              <span class="fitness-score">${workoutSuitability.postWorkout?.rating || 'N/A'}/10</span>
            </div>
            <p><strong>Best Timing:</strong> ${workoutSuitability.postWorkout?.timing || 'N/A'}</p>
            <div class="suitability-lists">
              <div class="benefits-list">
                <h6><i class="fas fa-check-circle" style="color: var(--success);"></i> Benefits</h6>
                <ul>
                  ${workoutSuitability.postWorkout?.benefits?.map(b => `<li>${b}</li>`).join('') || '<li>No data available</li>'}
                </ul>
              </div>
              <div class="concerns-list">
                <h6><i class="fas fa-exclamation-circle" style="color: var(--warning);"></i> Concerns</h6>
                <ul>
                  ${workoutSuitability.postWorkout?.concerns?.map(c => `<li>${c}</li>`).join('') || '<li>No data available</li>'}
                </ul>
              </div>
            </div>
          </div>
        </div>
        
        ${workoutSuitability.bestFor?.length > 0 ? `
          <div class="best-for-workouts">
            <h5><i class="fas fa-award" style="color: var(--success);"></i> Best For</h5>
            <div class="workout-tags">
              ${workoutSuitability.bestFor.map(w => `<span class="workout-tag">${w}</span>`).join('')}
            </div>
          </div>
        ` : ''}
      </div>
      
      <div class="protein-analysis">
        <h4><i class="fas fa-drumstick-bite" style="color: var(--primary);"></i> Protein Analysis</h4>
        <div class="protein-grid">
          <div class="protein-item">
            <span class="protein-label">Quantity</span>
            <span class="protein-value">${proteinAnalysis.quantity || 'N/A'}</span>
          </div>
          <div class="protein-item">
            <span class="protein-label">Quality</span>
            <span class="protein-value">${proteinAnalysis.quality || 'N/A'}</span>
          </div>
          <div class="protein-item">
            <span class="protein-label">BCAA Content</span>
            <span class="protein-value">${proteinAnalysis.aminoAcids?.bcaa || 'N/A'}</span>
          </div>
          <div class="protein-item">
            <span class="protein-label">Leucine</span>
            <span class="protein-value">${proteinAnalysis.aminoAcids?.leucine || 'N/A'}</span>
          </div>
          <div class="protein-item">
            <span class="protein-label">Complete Protein</span>
            <span class="protein-value">${proteinAnalysis.aminoAcids?.complete ? 'Yes' : 'No'}</span>
          </div>
          <div class="protein-item">
            <span class="protein-label">Absorption Rate</span>
            <span class="protein-value">${proteinAnalysis.absorptionRate || 'N/A'}</span>
          </div>
        </div>
      </div>
      
      <div class="energy-provision">
        <h4><i class="fas fa-bolt" style="color: var(--warning);"></i> Energy Provision</h4>
        <div class="energy-grid">
          <div class="energy-item">
            <span class="energy-label">Glycemic Load</span>
            <span class="energy-value">${data.energyProvision?.glycemicLoad || 'N/A'}</span>
          </div>
          <div class="energy-item">
            <span class="energy-label">Energy Release</span>
            <span class="energy-value">${data.energyProvision?.energyRelease || 'N/A'}</span>
          </div>
        </div>
        
        <div class="workout-support">
          <h5>Workout Support Levels</h5>
          <div class="support-grid">
            <div class="support-item">
              <span class="support-label">Endurance</span>
              <div class="progress-bar">
                <div class="progress" style="width: ${data.energyProvision?.enduranceSupport * 10 || 0}%; 
                  background-color: var(--primary);">
                </div>
              </div>
              <span class="support-value">${data.energyProvision?.enduranceSupport || 'N/A'}/10</span>
            </div>
            <div class="support-item">
              <span class="support-label">Strength</span>
              <div class="progress-bar">
                <div class="progress" style="width: ${data.energyProvision?.strengthSupport * 10 || 0}%; 
                  background-color: var(--secondary);">
                </div>
              </div>
              <span class="support-value">${data.energyProvision?.strengthSupport || 'N/A'}/10</span>
            </div>
            <div class="support-item">
              <span class="support-label">HIIT</span>
              <div class="progress-bar">
                <div class="progress" style="width: ${data.energyProvision?.hiitSupport * 10 || 0}%; 
                  background-color: var(--warning);">
                </div>
              </div>
              <span class="support-value">${data.energyProvision?.hiitSupport || 'N/A'}/10</span>
            </div>
          </div>
        </div>
      </div>
      
      <div class="recovery-potential">
        <h4><i class="fas fa-heartbeat" style="color: var(--success);"></i> Recovery Potential</h4>
        <div class="recovery-header">
          <span>Overall Recovery Rating: </span>
          <span class="recovery-rating">${data.recoveryPotential?.rating || 'N/A'}/10</span>
        </div>
        <div class="recovery-grid">
          <div class="recovery-item">
            <span class="recovery-label">Inflammation Reduction</span>
            <span class="recovery-value">${data.recoveryPotential?.inflammationReduction || 'N/A'}</span>
          </div>
          <div class="recovery-item">
            <span class="recovery-label">Glycogen Replenishment</span>
            <span class="recovery-value">${data.recoveryPotential?.glycogenReplenishment || 'N/A'}</span>
          </div>
          <div class="recovery-item">
            <span class="recovery-label">Muscle Repair</span>
            <span class="recovery-value">${data.recoveryPotential?.muscleRepair || 'N/A'}</span>
          </div>
        </div>
      </div>
      
      ${data.supplementSuggestions ? `
        <div class="supplement-suggestions">
          <h4><i class="fas fa-pills" style="color: var(--primary);"></i> Supplement Suggestions</h4>
          <p>${data.supplementSuggestions}</p>
        </div>
      ` : ''}
    `;
  }
  
  // Insights section
  const insightsDiv = document.getElementById('insights');
  if (data.insights && data.insights.length > 0) {
    insightsDiv.innerHTML = data.insights.map(insight => `
      <div class="insight-card">
        <h4><i class="fas fa-lightbulb"></i> ${insight.category}</h4>
        <p>${insight.details}</p>
        <div class="recommendation">
          <i class="fas fa-arrow-right"></i>
          <span>${insight.recommendation}</span>
        </div>
      </div>
    `).join('');
  } else {
    insightsDiv.innerHTML = '<p>No insights available for this item.</p>';
  }
  
  // Health Implications
  const implicationsDiv = document.getElementById('implications');
  implicationsDiv.innerHTML = `
    <div class="implication-box">
      <h4><i class="fas fa-hourglass-start"></i> Short Term Effects</h4>
      <ul class="implication-list">
        ${data.healthImplications?.shortTerm?.map(effect => `
          <li>
            <i class="fas fa-circle"></i>
            <span>${effect}</span>
          </li>
        `).join('') || '<li><span>No short-term effects listed</span></li>'}
      </ul>
    </div>
    <div class="implication-box">
      <h4><i class="fas fa-hourglass-end"></i> Long Term Effects</h4>
      <ul class="implication-list">
        ${data.healthImplications?.longTerm?.map(effect => `
          <li>
            <i class="fas fa-circle"></i>
            <span>${effect}</span>
          </li>
        `).join('') || '<li><span>No long-term effects listed</span></li>'}
      </ul>
    </div>
  `;
  
  // Alternatives
  const alternativesDiv = document.getElementById('alternatives');
  if (data.alternatives && data.alternatives.length > 0) {
    alternativesDiv.innerHTML = data.alternatives.map(alt => {
      if (typeof alt === 'string') {
        return `
          <div class="alternative-item">
            <i class="fas fa-leaf" style="color: var(--success);"></i>
            <span>${alt}</span>
          </div>
        `;
      } else {
        return `
          <div class="alternative-item">
            <i class="fas fa-leaf" style="color: var(--success);"></i>
            <div>
              <h4>${alt.name}</h4>
              <p><small>${alt.benefits}</small></p>
              ${alt.whereToFind ? `<p><small><strong>Where to find:</strong> ${alt.whereToFind}</small></p>` : ''}
              ${alt.preparation ? `<p><small><strong>Preparation:</strong> ${alt.preparation}</small></p>` : ''}
            </div>
          </div>
        `;
      }
    }).join('');
  } else {
    alternativesDiv.innerHTML = '<div class="alternative-item"><span>No alternatives suggested</span></div>';
  }
  
  // Add goal alignment section if available
  if (data.goalAlignment && data.goalAlignment.length > 0) {
    const insightsDiv = document.getElementById('insights');
    
    insightsDiv.innerHTML += `
      <div class="results-section">
        <h3><i class="fas fa-bullseye"></i> Goal Alignment</h3>
        <div class="goal-alignment">
          ${data.goalAlignment.map(goal => `
            <div class="alignment-card ${goal.alignment}-alignment">
              <div class="alignment-header">
                <h4>${goal.goalType}</h4>
                <span class="alignment-badge ${goal.alignment}-badge">
                  ${goal.alignment === 'good' ? 'Good Match' : goal.alignment === 'neutral' ? 'Neutral' : 'Poor Match'}
                </span>
              </div>
              <p>${goal.recommendation}</p>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }
  
  // Create enhanced nutrition charts
  window.cbPresentation?.renderAnalysis(original);
  createNutritionChart(data);
  createFoodProfileChart(original);
  createMacronutrientChart(data);
  
  // Show the AI assistant section
  document.getElementById('ai-assistant-container').style.display = 'block';
  
  // Log the scan to the database if authenticated
  if (window.auth.currentUser()) {
    logScan(currentMode, {
      rating: original.rating ?? null,
      timestamp: new Date().toISOString(),
      items: original?.foodIdentification?.mainItems || [],
      product_name: original.productMeta?.name || '',
      source: original.productMeta?.source || 'ai'
    });
  }

  // First result landed: record a streak day and offer install (once).
  if (window.cbViral && window.cbViral.recordScanDay) window.cbViral.recordScanDay();
  if (typeof showInstallBanner === 'function') showInstallBanner();
}

function createNutritionChart(data) {
  const chartEl = document.getElementById('nutritionChart');
  if (!chartEl) return;
  if (chartInstance) { chartInstance.destroy(); chartInstance = null; }
  const section = chartEl.closest('.results-section');
  const nutrition = data.nutritionEstimate || {};
  const entries = ['protein','carbs','fat','fiber'].map(key => [key, window.cb.number(nutrition[key])]).filter(([,value]) => value !== null);
  if (typeof Chart === 'undefined' || !entries.length) { section.style.display='none'; return; }
  section.style.display='block';
  section.querySelector('h3').textContent = data.productMeta?.source === 'off' ? 'Nutrients per 100 g' : 'Nutrients in this estimate';
  const ink = getComputedStyle(document.body).getPropertyValue('--text-primary').trim();
  chartInstance = new Chart(chartEl.getContext('2d'), {
    type:'bar',
    data:{ labels:entries.map(([key]) => key[0].toUpperCase()+key.slice(1)), datasets:[{label:'Grams',data:entries.map(([,value])=>value),backgroundColor:['#E854B6','#CBB7FF','#D7FE3F','#CBB7FF'],borderColor:'#171717',borderWidth:2}] },
    options:{ responsive:true, maintainAspectRatio:false, animation:matchMedia('(prefers-reduced-motion: reduce)').matches ? false : {duration:200}, plugins:{legend:{display:false}}, scales:{x:{ticks:{color:ink},grid:{display:false}},y:{beginAtZero:true,ticks:{color:ink},title:{display:true,text:'Grams',color:ink}}} }
  });
}

function createFoodProfileChart(data) {
  const canvas = document.getElementById('foodProfileChart');
  if (!canvas) return;
  if (typeof window.cbFoodProfileChartInstance?.destroy === 'function') window.cbFoodProfileChartInstance.destroy();
  window.cbFoodProfileChartInstance = null;
  const section = document.getElementById('food-profile-section');
  const score = window.cb.number(data.rating);
  const rawNova = window.cb.number(data.productMeta?.nova);
  const nova = [1,2,3,4].includes(rawNova) ? rawNova : null;
  const grade = String(data.productMeta?.nutriscore || '').toLowerCase();
  const nutritionGrade = {a:10,b:7.5,c:5,d:2.5,e:0}[grade] ?? null;
  const labels = ['App rating', 'Less processing', 'Nutrition grade', 'Safety'];
  const values = [score === null ? null : Math.min(score,10), nova === null ? null : (4-nova)/3*10, nutritionGrade, null];
  const note = document.getElementById('food-profile-note');
  note.textContent = `App rating: ${score === null ? 'unknown' : Math.min(score,10)+'/10'}. Processing: ${nova === null ? 'unknown' : 'NOVA '+nova+' of 4 (higher means more processing)'}. Nutrition grade: ${nutritionGrade === null ? 'unknown' : grade.toUpperCase()}. Safety: not assessed. A label or photo cannot verify food safety. Missing values are not plotted. Processing and grade are rescaled to 0–10 for the chart; higher means less processing or a higher grade.`;
  if (typeof Chart === 'undefined') { section.style.display='block'; canvas.style.display='none'; return; }
  canvas.style.display='block'; section.style.display='block';
  const ink = getComputedStyle(document.body).getPropertyValue('--text-primary').trim();
  const color = score === null ? '#888888' : score >= 7 ? '#18743B' : score >= 4 ? '#B17A17' : '#BA2828';
  window.cbFoodProfileChartInstance = new Chart(canvas.getContext('2d'), {
    type:'radar',
    data:{labels,datasets:[{label:'Available profile values',data:values,borderColor:color,backgroundColor:color+'20',pointBackgroundColor:color,pointRadius:5,borderWidth:2,spanGaps:false,fill:false}]},
    options:{responsive:true,maintainAspectRatio:false,animation:matchMedia('(prefers-reduced-motion: reduce)').matches ? false : {duration:200},plugins:{legend:{display:false}},scales:{r:{min:0,max:10,ticks:{stepSize:2,color:ink,backdropColor:'transparent'},pointLabels:{color:ink,font:{size:12}},grid:{color:ink+'30'},angleLines:{color:ink+'30'}}}}
  });
}

// Create a macronutrient pie chart for food mode
function createMacronutrientChart(data) {
  const macroChartEl = document.getElementById('macronutrientChart');
  
  if (!macroChartEl || !['food','gym'].includes(currentMode) || typeof Chart === 'undefined') return;
  
  const ctx = macroChartEl.getContext('2d');
  
  // Destroy previous chart instance if it exists
  if (window.macroChart) {
    window.macroChart.destroy();
  }
  
  const nutrition = data.nutritionEstimate || {};
  const grams = ['protein','carbs','fat'].map(key => window.cb.number(nutrition[key]));
  if (grams.some(value => value === null) || !grams.some(value => value > 0)) { macroSection.style.display='none'; return; }
  const calories = grams.map((value,i) => value * (i === 2 ? 9 : 4));
  const total = calories.reduce((a,b)=>a+b,0);
  const macroRatio = {protein:Math.round(calories[0]/total*100),carbs:Math.round(calories[1]/total*100),fat:Math.round(calories[2]/total*100)};
  macroSection.style.display='block';
  
  window.macroChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Protein', 'Carbs', 'Fat'],
      datasets: [{
        data: [macroRatio.protein, macroRatio.carbs, macroRatio.fat],
        backgroundColor: [
          '#E854B6', '#CBB7FF', '#D7FE3F'
        ],
        borderColor: [
          '#171717', '#171717', '#171717'
        ],
        borderWidth: 1
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom', labels:{color:getComputedStyle(document.body).getPropertyValue('--text-primary').trim()}
        },
        tooltip: {
          callbacks: {
            label: function(context) {
              return `${context.label}: ${context.raw}% of calories`;
            }
          }
        }
      }
    }
  });
}

// AI Chat Assistant functionality
async function submitAIQuestion() {
  const questionInput = document.getElementById('ai-question-input');
  const chatContainer = document.getElementById('ai-chat-container');
  
  const question = questionInput.value.trim();
  if (!question) return;
  const send = document.getElementById('ai-submit-button');
  if (send.disabled) return;
  send.disabled = true;
  
  // Add user message to chat
  chatContainer.innerHTML += `
    <div class="chat-message user-message">
      <div class="chat-bubble">
        <p>${window.cb.escapeHTML(question)}</p>
      </div>
      <div class="chat-avatar">
        <i class="fas fa-user"></i>
      </div>
    </div>
  `;
  
  // Clear input
  questionInput.value = '';
  
  // Add user message to conversation history
  conversationHistory.push({
    role: "user",
    content: question
  });
  
  // Show loading indicator
  chatContainer.innerHTML += `
    <div class="chat-message ai-message" id="ai-loading-message">
      <div class="chat-avatar">
        <i class="fas fa-robot"></i>
      </div>
      <div class="chat-bubble">
        <div class="chat-loading">
          <div class="chat-loading-dot"></div>
          <div class="chat-loading-dot"></div>
          <div class="chat-loading-dot"></div>
        </div>
      </div>
    </div>
  `;
  
  // Scroll to bottom
  chatContainer.scrollTop = chatContainer.scrollHeight;
  
  try {
    // Create system message based on analysis data
    let systemMessage = `You are a helpful nutrition assistant named CalcuBite AI. 
Answer questions about nutrition, ingredients, health implications, and dietary advice.
${analysisData ? 'The user has just scanned a food item with the following analysis:' : ''}`;

    if (analysisData) {
      if (currentMode === 'label') {
        systemMessage += `
- Overall health rating: ${analysisData.rating}/10
- Key concerning ingredients: ${analysisData.ingredients?.concerning?.map(i => i.name).join(', ') || 'None'}
- Main health insights: ${analysisData.insights?.map(i => i.category).join(', ') || 'None available'}`;
      } else {
        systemMessage += `
- Food identified: ${analysisData.foodIdentification?.mainItems?.join(', ') || 'Unknown'}
- Overall health rating: ${analysisData.rating}/10
- Key beneficial ingredients: ${analysisData.ingredients?.beneficial?.map(i => i.name).join(', ') || 'None'}
- Dietary considerations: ${analysisData.dietaryConsiderations?.join(', ') || 'None specified'}`;
      }
    }
    
    systemMessage += `
Be helpful, accurate, and provide evidence-based advice. Keep answers concise but informative.
If the user asks about something not related to nutrition or health, politely redirect them.`;

    // Prepare messages for the API
    const messages = [
      {
        role: "system",
        content: systemMessage
      }
    ];
    
    // Only use the last 10 messages to avoid token limits
    if (conversationHistory.length > 10) {
      conversationHistory = conversationHistory.slice(-10);
    }
    
    messages.push(...conversationHistory);
    
    // Make request to Gemini (free tier)
    let aiResponse;
    try {
      aiResponse = await aiChat(messages, { temperature: 0.7 });
    } catch (err) {
      throw new Error('AI service error: ' + (err.message || err));
    }
    aiResponse = aiResponse || "Sorry, I couldn't generate a response.";
    window.store.trackStat('chats');
    
    // Remove loading message
    const loadingMessage = document.getElementById('ai-loading-message');
    if (loadingMessage) loadingMessage.remove();
    
    // Add AI response to chat
    chatContainer.innerHTML += `
      <div class="chat-message ai-message">
        <div class="chat-avatar">
          <i class="fas fa-robot"></i>
        </div>
        <div class="chat-bubble">
          <p>${renderAdviceText(aiResponse)}</p>
        </div>
      </div>
    `;
    
    // Add AI response to conversation history
    conversationHistory.push({
      role: "assistant",
      content: aiResponse
    });
    
    // Scroll to bottom
    chatContainer.scrollTop = chatContainer.scrollHeight;
    
  } catch (error) {
    // Remove loading message
    const loadingMessage = document.getElementById('ai-loading-message');
    if (loadingMessage) loadingMessage.remove();
    
    // Show error message
    chatContainer.innerHTML += `
      <div class="chat-message ai-message">
        <div class="chat-avatar">
          <i class="fas fa-robot"></i>
        </div>
        <div class="chat-bubble error-bubble">
          <p>${window.cb.escapeHTML(error.message)} Please try again.</p>
        </div>
      </div>
    `;
    
    console.error('AI Chat Error:', error);
    
    // Scroll to bottom
    chatContainer.scrollTop = chatContainer.scrollHeight;
  } finally { send.disabled=false; questionInput.focus(); }
}

// Show dashboard functionality
function showDashboard(focusReport = false) {
  try {
    // Create dashboard modal if it doesn't exist
    let dashboardModal = document.getElementById('dashboard-modal');
    
    if (!dashboardModal) {
      dashboardModal = document.createElement('div');
      dashboardModal.id = 'dashboard-modal';
      dashboardModal.className = 'modal';
      
      dashboardModal.innerHTML = `
        <div class="modal-content">
          <div class="modal-header">
            <h2><i class="fas fa-tachometer-alt"></i> Your Dashboard</h2>
            <span class="close-modal">&times;</span>
          </div>
          <div class="modal-body">
            <div class="dashboard-content">
              <div class="dashboard-overview">
                <div class="dashboard-chart">
                  <h3><i class="fas fa-chart-line"></i> Scan History</h3>
                  <div class="chart-container" style="height: 250px;">
                    <canvas id="scan-history-chart"></canvas>
                  </div>
                </div>
                <div class="dashboard-stats">
                  <div class="stat-card">
                    <div class="stat-icon">
                      <i class="fas fa-camera"></i>
                    </div>
                    <div class="stat-data">
                      <h4>Total Scans</h4>
                      <p id="dashboard-total-scans">0</p>
                    </div>
                  </div>
                  <div class="stat-card">
                    <div class="stat-icon">
                      <i class="fas fa-calendar-check"></i>
                    </div>
                    <div class="stat-data">
                      <h4>Recent Activity</h4>
                      <p id="dashboard-last-scan">Never</p>
                    </div>
                  </div>
                  <div class="stat-card">
                    <div class="stat-icon">
                      <i class="fas fa-bolt"></i>
                    </div>
                    <div class="stat-data">
                      <h4>Cost</h4>
                      <p id="dashboard-scans-remaining">Free</p>
                    </div>
                  </div>
                </div>
              </div>
              
              <div class="dashboard-section health-goals">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <h3><i class="fas fa-bullseye"></i> Health Goals</h3>
                  <button id="add-goal-button" class="secondary-button"><i class="fas fa-plus"></i> Add Goal</button>
                </div>
                <div id="goals-container" class="goals-container">
                  <div class="add-goal-card" id="no-goals-placeholder">
                    <p>You haven't set any health goals yet. Click "Add Goal" to get started!</p>
                  </div>
                </div>
              </div>
              
              <div class="dashboard-section">
                <h3><i class="fas fa-history"></i> Recent Scans</h3>
                <div class="recent-scans">
                  <div id="recent-scans-list" class="scans-list">
                    <div class="empty-state" id="no-scans-placeholder">
                      <i class="fas fa-camera-retro"></i>
                      <p>You haven't scanned any items yet. Start scanning to see your history here!</p>
                      <button id="start-scanning-btn" class="primary-button">Start Scanning</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
      
      document.body.appendChild(dashboardModal);
      
      // Close button event
      const closeBtn = dashboardModal.querySelector('.close-modal');
      closeBtn.addEventListener('click', () => {
        dashboardModal.style.display = 'none';
        
        // Destroy chart to avoid canvas reuse issues
        if (window.scanHistoryChart) {
          window.scanHistoryChart.destroy();
          window.scanHistoryChart = null;
        }
        if (window.diaryWeekChart) {
          window.diaryWeekChart.destroy();
          window.diaryWeekChart = null;
        }
      });
      
      // Add goal button
      const addGoalBtn = dashboardModal.querySelector('#add-goal-button');
      addGoalBtn.addEventListener('click', showAddGoalModal);
      
      // Start scanning button
      const startScanningBtn = dashboardModal.querySelector('#start-scanning-btn');
      startScanningBtn.addEventListener('click', () => {
        dashboardModal.style.display = 'none';
      });

      // Food diary section (diary.js)
      if (window.diary) window.diary.enhanceDashboard(dashboardModal);
    }
    
    // Fetch user's dashboard data
    fetchDashboardData().then(() => {
      // Show the modal
      dashboardModal.style.display = 'block';
      
      // Update dashboard UI with fetched data
      updateDashboardUI();
      
      // Create chart
      createScanHistoryChart();
      if (window.diary) window.diary.enhanceDashboard(dashboardModal);
      if (focusReport === true) dashboardModal.querySelector('.diary-dashboard-section')?.scrollIntoView({block:'start',behavior:'instant'});
    }).catch(error => {
      console.error('Error showing dashboard:', error);
      window.cbToast?.("Couldn't load the dashboard. Try again.");
    });
    
  } catch (error) {
    console.error('Error showing dashboard:', error);
    window.cbToast?.("Couldn't open the dashboard. Try again.");
  }
}

// Fetch dashboard data
async function fetchDashboardData() {
  try {
    // Read from local store (synced with MantleDB)
    const scanData = window.store.getScans();
    const goalData = window.store.getGoals();
    const profileData = window.auth.userProfile() || { scans_remaining: 0 };

    // Store data for UI update
    userDashboardData = {
      scans: scanData || [],
      goals: goalData || [],
      profile: profileData
    };

    // Update global variable for user health goals
    userHealthGoals = goalData?.map(g => ({
      id: g.id,
      type: g.goal_type,
      target: g.target,
      timeline: g.timeline,
      notes: g.notes,
      progress: g.progress
    })) || [];

    return userDashboardData;
    
  } catch (error) {
    console.error('Error fetching dashboard data:', error);
    throw error;
  }
}

// Update dashboard UI with data
function updateDashboardUI() {
  if (!userDashboardData) return;
  
  // Update stats
  const totalScansEl = document.getElementById('dashboard-total-scans');
  const scansRemainingEl = document.getElementById('dashboard-scans-remaining');
  const lastScanEl = document.getElementById('dashboard-last-scan');
  
  if (totalScansEl) totalScansEl.textContent = userDashboardData.scans?.length || 0;
  if (scansRemainingEl) scansRemainingEl.textContent = 'Free';
  
  // Last scan date
  if (lastScanEl) {
    if (userDashboardData.scans && userDashboardData.scans.length > 0) {
      const lastScanDate = new Date(userDashboardData.scans[0].created_at);
      lastScanEl.textContent = lastScanDate.toLocaleDateString();
    } else {
      lastScanEl.textContent = 'Never';
    }
  }
  
  // Update recent scans list
  const recentScansList = document.getElementById('recent-scans-list');
  const noScansPlaceholder = document.getElementById('no-scans-placeholder');

  if (recentScansList) {
    if (userDashboardData.scans.length > 0) {
      if (noScansPlaceholder) noScansPlaceholder.style.display = 'none';
      
      // Clear existing list
      recentScansList.innerHTML = '';
      
      // Add scan items (up to 5)
      const recentScans = userDashboardData.scans.slice(0, 5);
      
      recentScans.forEach(scan => {
        const scanDate = new Date(scan.created_at).toLocaleDateString();
        const scanItem = document.createElement('div');
        scanItem.className = 'scan-item';
        
        let scanIcon, scanType;
        switch (scan.scan_type) {
          case 'label':
            scanIcon = 'tag';
            scanType = 'Label Analysis';
            break;
          case 'food':
            scanIcon = 'utensils';
            scanType = 'Food Analysis';
            break;
          case 'gym':
            scanIcon = 'dumbbell';
            scanType = 'Gym Analysis';
            break;
          default:
            scanIcon = 'camera';
            scanType = 'Scan';
        }
        
        // Get food items for display and actual rating from scan data
        const foodItems = scan.scan_data?.items ? scan.scan_data.items.join(', ') : 
                          (scanType === 'Label Analysis' ? 'Food label' : 'Food item');
        const scanRating = scan.scan_data?.rating !== undefined ? scan.scan_data.rating : 'N/A';
        
        scanItem.innerHTML = `
          <div class="scan-icon">
            <i class="fas fa-${scanIcon}"></i>
          </div>
          <div class="scan-details">
            <h4>${scanType}</h4>
            <p class="scan-date">${scanDate}</p>
            <p class="scan-item-name">${window.cb.escapeHTML(foodItems)}</p>
          </div>
          <div class="scan-rating">${window.cb.escapeHTML(scanRating ?? 'N/A')}</div>
        `;
        
        recentScansList.appendChild(scanItem);
      });
    } else if (noScansPlaceholder) {
      noScansPlaceholder.style.display = 'flex';
    }
  }
  
  // Update health goals
  const goalsContainer = document.getElementById('goals-container');
  const noGoalsPlaceholder = document.getElementById('no-goals-placeholder');
  
  if (goalsContainer) {
    if (userDashboardData.goals.length > 0) {
      if (noGoalsPlaceholder) noGoalsPlaceholder.style.display = 'none';
      
      // Clear existing goals
      goalsContainer.innerHTML = '';
      
      // Add goal cards
      userDashboardData.goals.forEach(rawGoal => {
        const goal = window.cb.safeAnalysis(rawGoal);
        goal.progress = Math.min(100, window.cb.number(rawGoal.progress) || 0);
        const goalCard = document.createElement('div');
        goalCard.className = 'goal-card';
        goalCard.id = `goal-${goal.id}`;
        
        let goalIcon;
        switch (goal.goal_type.toLowerCase()) {
          case 'weight loss':
            goalIcon = 'weight';
            break;
          case 'muscle gain':
            goalIcon = 'dumbbell';
            break;
          case 'nutrition':
            goalIcon = 'apple-alt';
            break;
          case 'health':
            goalIcon = 'heartbeat';
            break;
          default:
            goalIcon = 'bullseye';
        }
        
        goalCard.innerHTML = `
          <div class="goal-header">
            <h4><i class="fas fa-${goalIcon}"></i> ${goal.goal_type}</h4>
            <button class="delete-goal" data-id="${goal.id}">
              <i class="fas fa-times"></i>
            </button>
          </div>
          <div class="goal-details">
            <p><strong>Target:</strong> ${goal.target}</p>
            <p><strong>Timeline:</strong> ${goal.timeline || 'Not specified'}</p>
            ${goal.notes ? `<p><strong>Notes:</strong> ${goal.notes}</p>` : ''}
          </div>
          <div class="goal-progress">
            <div class="progress-bar">
              <div class="progress" style="width: ${goal.progress}%; background-color: var(--primary);"></div>
            </div>
            <small>${goal.progress}% complete</small>
          </div>
        `;
        
        goalsContainer.appendChild(goalCard);
        
        // Add delete event listener
        const deleteBtn = goalCard.querySelector('.delete-goal');
        deleteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteGoal(goal.id);
        });
      });
      
      // Add "Add Goal" card at the end
      const addGoalCard = document.createElement('div');
      addGoalCard.className = 'add-goal-card';
      addGoalCard.innerHTML = `
        <i class="fas fa-plus"></i>
        <p>Add New Goal</p>
      `;
      
      addGoalCard.addEventListener('click', showAddGoalModal);
      goalsContainer.appendChild(addGoalCard);
      
    } else {
      // No goals placeholder
      goalsContainer.innerHTML = `
        <div class="add-goal-card" id="no-goals-placeholder">
          <p>You haven't set any health goals yet. Click "Add Goal" to get started!</p>
        </div>
      `;
      
      // Add click event
      const addGoalCard = goalsContainer.querySelector('.add-goal-card');
      if (addGoalCard) {
        addGoalCard.addEventListener('click', showAddGoalModal);
      }
    }
  }
}

// Show add goal modal
function showAddGoalModal() {
  // Create modal if it doesn't exist
  let goalModal = document.getElementById('add-goal-modal');
  
  if (!goalModal) {
    goalModal = document.createElement('div');
    goalModal.id = 'add-goal-modal';
    goalModal.className = 'modal';
    
    goalModal.innerHTML = `
      <div class="modal-content">
        <div class="modal-header">
          <h2><i class="fas fa-plus-circle"></i> Add Health Goal</h2>
          <span class="close-modal">&times;</span>
        </div>
        <div class="modal-body">
          <form id="add-goal-form">
            <div class="form-group">
              <label for="goal-type">Goal Type</label>
              <select id="goal-type" required>
                <option value="">Select a goal type</option>
                <option value="Weight Loss">Weight Loss</option>
                <option value="Muscle Gain">Muscle Gain</option>
                <option value="Nutrition">Nutrition</option>
                <option value="Health">Health Improvement</option>
                <option value="Fitness">Fitness</option>
              </select>
            </div>
            <div class="form-group">
              <label for="goal-target">Target</label>
              <input type="text" id="goal-target" placeholder="E.g., Lose 10 pounds, Reduce sugar intake" required>
            </div>
            <div class="form-group">
              <label for="goal-timeline">Timeline (optional)</label>
              <input type="text" id="goal-timeline" placeholder="E.g., 3 months, By December">
            </div>
            <div class="form-group">
              <label for="goal-notes">Notes (optional)</label>
              <textarea id="goal-notes" rows="3" placeholder="Additional details or notes"></textarea>
            </div>
            <button type="submit" class="primary-button">Save Goal</button>
          </form>
        </div>
      </div>
    `;
    
    document.body.appendChild(goalModal);
    
    // Close button event
    const closeBtn = goalModal.querySelector('.close-modal');
    closeBtn.addEventListener('click', () => {
      goalModal.style.display = 'none';
    });
    
    // Form submission
    const form = goalModal.querySelector('#add-goal-form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      saveGoal();
    });
  }
  
  // Reset form
  const form = goalModal.querySelector('#add-goal-form');
  if (form) form.reset();
  
  // Show modal
  goalModal.style.display = 'block';
}

// Save goal to database
async function saveGoal() {
  try {
    const goalType = document.getElementById('goal-type').value;
    const target = document.getElementById('goal-target').value;
    const timeline = document.getElementById('goal-timeline').value;
    const notes = document.getElementById('goal-notes').value;
    
    const result = window.store.addGoal({
      goal_type: goalType,
      target: target,
      timeline: timeline,
      notes: notes,
      progress: 0
    });

    if (!result.ok && result.duplicate) {
      window.cbToast?.('You already have this goal in your dashboard.');
      return;
    }
    
    // Close modal
    const goalModal = document.getElementById('add-goal-modal');
    if (goalModal) goalModal.style.display = 'none';
    
    // Refresh dashboard data
    await fetchDashboardData();
    updateDashboardUI();
    
    // Show success message
    window.cbToast?.('Goal saved');
    
  } catch (error) {
    console.error('Error saving goal:', error);
    window.cbToast?.("Couldn't save that goal. Try again.");
  }
}

// Delete goal
async function deleteGoal(goalId) {
  if (!confirm('Are you sure you want to delete this goal?')) {
    return;
  }
  
  try {
    window.store.deleteGoal(goalId);
    
    // Remove from UI
    const goalCard = document.getElementById(`goal-${goalId}`);
    if (goalCard) goalCard.remove();
    
    // Refresh dashboard data
    await fetchDashboardData();
    updateDashboardUI();
    
  } catch (error) {
    console.error('Error deleting goal:', error);
    window.cbToast?.("Couldn't delete that goal. Try again.");
  }
}

// Dashboard link
const dashboardLink = document.getElementById('dashboard-link');
if (dashboardLink) {
    dashboardLink.addEventListener('click', (e) => {
        e.preventDefault();
        showDashboard();
    });
}

// Theme toggle functionality
// Inline SVGs (Font Awesome Free 6.4.0, CC BY 4.0), same art as app.html:
// the toggle must keep working even if the icon CDN fails.
const ICON_SUN = '<svg viewBox="0 0 512 512" aria-hidden="true" focusable="false"><path fill="currentColor" d="M361.5 1.2c5 2.1 8.6 6.6 9.6 11.9L391 121l107.9 19.8c5.3 1 9.8 4.6 11.9 9.6s1.5 10.7-1.6 15.2L446.9 256l62.3 90.3c3.1 4.5 3.7 10.2 1.6 15.2s-6.6 8.6-11.9 9.6L391 391 371.1 498.9c-1 5.3-4.6 9.8-9.6 11.9s-10.7 1.5-15.2-1.6L256 446.9l-90.3 62.3c-4.5 3.1-10.2 3.7-15.2 1.6s-8.6-6.6-9.6-11.9L121 391 13.1 371.1c-5.3-1-9.8-4.6-11.9-9.6s-1.5-10.7 1.6-15.2L65.1 256 2.8 165.7c-3.1-4.5-3.7-10.2-1.6-15.2s6.6-8.6 11.9-9.6L121 121 140.9 13.1c1-5.3 4.6-9.8 9.6-11.9s10.7-1.5 15.2 1.6L256 65.1 346.3 2.8c4.5-3.1 10.2-3.7 15.2-1.6zM160 256a96 96 0 1 1 192 0 96 96 0 1 1 -192 0zm224 0a128 128 0 1 0 -256 0 128 128 0 1 0 256 0z"/></svg>';
const ICON_MOON = '<svg viewBox="0 0 384 512" aria-hidden="true" focusable="false"><path fill="currentColor" d="M223.5 32C100 32 0 132.3 0 256S100 480 223.5 480c60.6 0 115.5-24.2 155.8-63.4c5-4.9 6.3-12.5 3.1-18.7s-10.1-9.7-17-8.5c-9.8 1.7-19.8 2.6-30.1 2.6c-96.9 0-175.5-78.8-175.5-176c0-65.8 36-123.1 89.3-153.3c6.1-3.5 9.2-10.5 7.7-17.3s-7.3-11.9-14.3-12.5c-6.3-.5-12.6-.8-19-.8z"/></svg>';
function toggleTheme() {
  const body = document.body;
  const themeToggle = document.getElementById('theme-toggle');

  if (currentTheme === 'light') {
    body.classList.add('dark-theme');
    themeToggle.innerHTML = ICON_SUN;
    currentTheme = 'dark';
  } else {
    body.classList.remove('dark-theme');
    themeToggle.innerHTML = ICON_MOON;
    currentTheme = 'light';
  }
  window.cb.storage.set('cb_theme', currentTheme);
  themeToggle.setAttribute('aria-label', currentTheme === 'dark' ? 'Use light theme' : 'Use dark theme');
  if (analysisData) { createNutritionChart(window.cb.safeAnalysis(analysisData)); createMacronutrientChart(window.cb.safeAnalysis(analysisData)); createFoodProfileChart(analysisData); }
}

// Create scan history chart
function createScanHistoryChart() {
  const chartCanvas = document.getElementById('scan-history-chart');
  if (!chartCanvas) return;
  
  // Check if chart instance exists and destroy it
  if (window.scanHistoryChart) {
    window.scanHistoryChart.destroy();
    window.scanHistoryChart = null;
  }
  
  // Group scan data by date
  const scansByDate = {};
  
  if (userDashboardData?.scans) {
    // Create date range for the last 14 days
    const dateLabels = [];
    const now = new Date();
    for (let i = 13; i >= 0; i--) {
      const date = new Date();
      date.setDate(now.getDate() - i);
      const dateStr = date.toISOString().split('T')[0];
      dateLabels.push(dateStr);
      scansByDate[dateStr] = 0;
    }
    
    // Count scans by date
    userDashboardData.scans.forEach(scan => {
      const scanDate = new Date(scan.created_at);
      const dateStr = scanDate.toISOString().split('T')[0];
      if (scansByDate[dateStr] !== undefined) {
        scansByDate[dateStr]++;
      }
    });
    
    // Convert object to arrays for Chart.js
    const labels = Object.keys(scansByDate).sort();
    const data = labels.map(date => scansByDate[date]);
    
    // Format labels for display (e.g., "Apr 15")
    const formattedLabels = labels.map(date => {
      const d = new Date(date);
      return `${d.toLocaleString('default', { month: 'short' })} ${d.getDate()}`;
    });
    
    try {
      window.scanHistoryChart = new Chart(chartCanvas, {
        type: 'line',
        data: {
          labels: formattedLabels,
          datasets: [{
            label: 'Scans',
            data: data,
            backgroundColor: 'rgba(79, 70, 229, 0.2)',
            borderColor: 'rgba(79, 70, 229, 1)',
            tension: 0.4,
            fill: true,
            pointBackgroundColor: 'rgba(79, 70, 229, 1)',
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              display: false
            },
            title: {
              display: true,
              text: 'Scan Activity (Last 14 Days)'
            }
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: {
                precision: 0
              }
            },
            x: {
              grid: {
                display: false
              }
            }
          }
        }
      });
    } catch (err) {
      console.error('Error creating chart:', err);
      
      // Fallback for chart creation error
      if (chartCanvas) {
        chartCanvas.getContext('2d').clearRect(0, 0, chartCanvas.width, chartCanvas.height);
        chartCanvas.insertAdjacentHTML('afterend', 
          `<div class="chart-fallback" style="text-align: center; padding: 20px;">
             <i class="fas fa-chart-line" style="color: var(--primary); font-size: 2rem; margin-bottom: 0.5rem;"></i>
             <p>No scan history available to display</p>
           </div>`
        );
      }
    }
  } else {
    // Handle case when no scan data is available
    if (chartCanvas) {
      chartCanvas.getContext('2d').clearRect(0, 0, chartCanvas.width, chartCanvas.height);
      chartCanvas.insertAdjacentHTML('afterend', 
        `<div class="chart-fallback" style="text-align: center; padding: 20px;">
           <i class="fas fa-chart-line" style="color: var(--primary); font-size: 2rem; margin-bottom: 0.5rem;"></i>
           <p>No scan history available to display</p>
         </div>`
      );
    }
  }
}

// Initialize event listeners
document.addEventListener('DOMContentLoaded', () => {
  // Show landing page for unauthenticated users
  const isAuthenticated = window.auth && window.auth.currentUser();
  const landingPage = document.getElementById('landing-page');
  const appContainer = document.getElementById('app-container');
  const authContainer = document.getElementById('auth-container');
  
  if (!isAuthenticated && landingPage) {
    landingPage.style.display = 'block';
    appContainer.style.display = 'none';
    authContainer.style.display = 'none';
    document.body.classList.add('landing-mode');
    
    // Mobile menu functionality
    const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
    const landingNav = document.querySelector('.landing-nav');
    
    if (mobileMenuToggle) {
      mobileMenuToggle.addEventListener('click', () => {
        landingNav.classList.toggle('show');
        mobileMenuToggle.querySelector('i').classList.toggle('fa-bars');
        mobileMenuToggle.querySelector('i').classList.toggle('fa-times');
      });
      
      // Close menu when clicking navigation items
      const navLinks = landingNav.querySelectorAll('a');
      navLinks.forEach(link => {
        link.addEventListener('click', () => {
          landingNav.classList.remove('show');
          mobileMenuToggle.querySelector('i').classList.remove('fa-times');
          mobileMenuToggle.querySelector('i').classList.add('fa-bars');
        });
      });
    }
  }
  
  // Add landing page auth navigation
  const landingLoginBtn = document.getElementById('landing-login-btn');
  const landingSignupBtn = document.getElementById('landing-signup-btn');
  const heroSignupBtn = document.getElementById('hero-signup-btn');
  const ctaSignupBtn = document.getElementById('cta-signup-btn');
  
  if (landingLoginBtn) {
    landingLoginBtn.addEventListener('click', () => {
      showLoginForm();
      document.getElementById('landing-page').style.display = 'none';
      document.getElementById('auth-container').style.display = 'flex';
    });
  }
  
  if (landingSignupBtn) {
    landingSignupBtn.addEventListener('click', () => {
      showRegisterForm();
      document.getElementById('landing-page').style.display = 'none';
      document.getElementById('auth-container').style.display = 'flex';
    });
  }
  
  if (heroSignupBtn) {
    heroSignupBtn.addEventListener('click', () => {
      showRegisterForm();
      document.getElementById('landing-page').style.display = 'none';
      document.getElementById('auth-container').style.display = 'flex';
    });
  }
  
  if (ctaSignupBtn) {
    ctaSignupBtn.addEventListener('click', () => {
      showRegisterForm();
      document.getElementById('landing-page').style.display = 'none';
      document.getElementById('auth-container').style.display = 'flex';
    });
  }
  
  // AI Chat submit button
  const aiSubmitBtn = document.getElementById('ai-submit-button');
  if (aiSubmitBtn) {
    aiSubmitBtn.addEventListener('click', submitAIQuestion);
  }
  
  // AI Chat input enter key
  const aiQuestionInput = document.getElementById('ai-question-input');
  if (aiQuestionInput) {
    aiQuestionInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        submitAIQuestion();
      }
    });
  }
  
  // Theme toggle
  const themeToggle = document.getElementById('theme-toggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', toggleTheme);
  }

  // Personalized health advice button
  const adviceBtn = document.getElementById('get-health-advice');
  if (adviceBtn) {
    adviceBtn.addEventListener('click', handleHealthAdvice);
  }
  
  // Hide macronutrient section initially
  if (macroSection) {
    macroSection.style.display = 'none';
  }
  
  // Additional landing page animations
  document.addEventListener('DOMContentLoaded', function() {
    // Add scroll animations to landing page elements
    if (document.querySelector('.landing-page')) {
      const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            entry.target.classList.add('animate-in');
          }
        });
      }, {
        threshold: 0.1
      });
      
      document.querySelectorAll('.feature-card, .step-card, .testimonial-card, .section-header').forEach(el => {
        el.classList.add('animate-item');
        observer.observe(el);
      });
    }
    
    // Make device mockup interactive
    const deviceMockup = document.querySelector('.device-mockup');
    if (deviceMockup) {
      deviceMockup.addEventListener('mousemove', (e) => {
        const rect = deviceMockup.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width - 0.5;
        const y = (e.clientY - rect.top) / rect.height - 0.5;
        
        deviceMockup.style.transform = `rotate(${-5 + x * 5}deg) translateY(${-20 + y * 10}px)`;
      });
      
      deviceMockup.addEventListener('mouseleave', () => {
        deviceMockup.style.transform = 'rotate(-5deg) translateY(-20px)';
      });
    }
  });
  
});

// Register service worker for PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(registration => {
        console.log('ServiceWorker registration successful with scope: ', registration.scope);
      }).catch(error => {
        console.log('ServiceWorker registration failed: ', error);
      });
  });
}

// Create a variable to track if installation prompt has been shown
let deferredPrompt;

// Listen for beforeinstallprompt event
window.addEventListener('beforeinstallprompt', (e) => {
  // Prevent Chrome 67 and earlier from automatically showing the prompt
  e.preventDefault();
  // Stash the event so it can be triggered later
  deferredPrompt = e;
  
  // Install banner is NOT shown on load. It fires once, after the first
  // result lands (see displayResults), so the prompt follows value.
});

// Function to show install banner
function showInstallBanner() {
  if (!deferredPrompt) return;
  
  // Check if banner already exists
  if (document.getElementById('install-banner')) return;
  
  // Create install banner
  const banner = document.createElement('div');
  banner.id = 'install-banner';
  banner.className = 'install-banner';
  banner.innerHTML = `
    <div class="install-content">
      <img src="/6233209994745069536_120.jpg" alt="CalcuBite Icon" width="40" height="40">
      <div class="install-text">
        <strong>Add CalcuBite to Home Screen</strong>
        <span>Install for a better experience</span>
      </div>
    </div>
    <div class="install-actions">
      <button id="install-later">Later</button>
      <button id="install-now" class="primary-button">Install</button>
    </div>
    <button id="close-install-banner" aria-label="Close"><i class="fas fa-times"></i></button>
  `;
  
  document.body.appendChild(banner);
  
  // Add event listeners to buttons
  document.getElementById('install-now').addEventListener('click', () => {
    // Hide the banner
    banner.style.display = 'none';
    
    // Show the installation prompt
    deferredPrompt.prompt();
    
    // Wait for the user to respond to the prompt
    deferredPrompt.userChoice.then((choiceResult) => {
      if (choiceResult.outcome === 'accepted') {
        console.log('User accepted the install prompt');
      } else {
        console.log('User dismissed the install prompt');
      }
      // Clear the saved prompt since it can't be used again
      deferredPrompt = null;
    });
  });
  
  document.getElementById('install-later').addEventListener('click', () => {
    banner.style.display = 'none';
  });
  
  document.getElementById('close-install-banner').addEventListener('click', () => {
    banner.style.display = 'none';
  });
}
