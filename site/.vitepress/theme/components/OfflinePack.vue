<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { useI18n } from '../lib/bilingual.mjs';

const { mode } = useI18n();
const isVi = computed(() => mode.value === 'vi');

const manifest = ref(null);
const loadError = ref('');
const supported = ref(false);
const selected = ref('all'); // 'all' | 'audio' | 'images'
const cachedCount = ref(0);
const totalCount = ref(0);
const doneCount = ref(0);
const failCount = ref(0);
const isDownloading = ref(false);
const statusText = ref('');
const storageQuota = ref(null);
const storageUsage = ref(null);
let stopFlag = false;

function formatMB(bytes) {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / 1024 / 1024;
  return mb < 1 ? `${Math.round(bytes / 1024)} KB` : `${mb.toFixed(1)} MB`;
}

const activeUrls = computed(() => {
  if (!manifest.value) return [];
  if (selected.value === 'audio') return manifest.value.audio || [];
  if (selected.value === 'images') return manifest.value.images || [];
  return [...(manifest.value.images || []), ...(manifest.value.audio || [])];
});

const activeBytes = computed(() => {
  if (!manifest.value) return 0;
  if (selected.value === 'audio') return manifest.value.audioBytes || 0;
  if (selected.value === 'images') return manifest.value.imageBytes || 0;
  return manifest.value.totalBytes || 0;
});

const freeBytes = computed(() => {
  if (storageQuota.value == null || storageUsage.value == null) return null;
  return Math.max(0, storageQuota.value - storageUsage.value);
});

const progressPct = computed(() => {
  if (!totalCount.value) return 0;
  return Math.min(100, Math.round((doneCount.value / totalCount.value) * 100));
});

const lowSpaceWarning = computed(() => {
  if (freeBytes.value == null || !activeBytes.value) return false;
  return freeBytes.value < activeBytes.value * 1.15;
});

async function refreshStorage() {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return;
  try {
    const est = await navigator.storage.estimate();
    storageQuota.value = typeof est.quota === 'number' ? est.quota : null;
    storageUsage.value = typeof est.usage === 'number' ? est.usage : null;
  } catch {
    // ignore
  }
}

async function refreshCachedCount() {
  if (!supported.value || !manifest.value) return;
  try {
    const cache = await caches.open(manifest.value.cacheName || 'apapsy-media-v1');
    const keys = await cache.keys();
    const cachedSet = new Set(keys.map((r) => new URL(r.url).pathname));
    const targets = activeUrls.value;
    let hits = 0;
    for (const u of targets) {
      if (cachedSet.has(u)) hits++;
    }
    cachedCount.value = hits;
    totalCount.value = targets.length;
    if (!isDownloading.value) doneCount.value = hits;
  } catch {
    // ignore
  }
}

async function loadManifest() {
  if (typeof window === 'undefined') return;
  supported.value = 'caches' in window;
  try {
    const res = await fetch('/data/offline-manifest.json');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    manifest.value = await res.json();
    await Promise.all([refreshStorage(), refreshCachedCount()]);
  } catch (err) {
    loadError.value = isVi.value
      ? 'Không tải được danh sách gói ngoại tuyến.'
      : 'Could not load offline package manifest.';
  }
}

async function startDownload() {
  if (!supported.value || !manifest.value || isDownloading.value) return;
  stopFlag = false;
  isDownloading.value = true;
  failCount.value = 0;
  statusText.value = isVi.value ? 'Đang kiểm tra bộ nhớ đệm…' : 'Checking cache…';

  try {
    const cacheName = manifest.value.cacheName || 'apapsy-media-v1';
    const cache = await caches.open(cacheName);
    const existingKeys = await cache.keys();
    const cachedSet = new Set(existingKeys.map((r) => new URL(r.url).pathname));
    const targets = activeUrls.value;
    totalCount.value = targets.length;

    const todo = targets.filter((u) => !cachedSet.has(u));
    doneCount.value = targets.length - todo.length;
    cachedCount.value = doneCount.value;

    if (!todo.length) {
      statusText.value = isVi.value ? 'Đã tải đầy đủ trên thiết bị này.' : 'Everything is already cached on this device.';
      isDownloading.value = false;
      return;
    }

    const CONCURRENCY = 8;
    let cursor = 0;
    statusText.value = isVi.value ? 'Đang tải…' : 'Downloading…';

    async function worker() {
      while (!stopFlag && cursor < todo.length) {
        const url = todo[cursor++];
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error('HTTP ' + res.status);
          await cache.put(url, res);
          doneCount.value++;
          cachedCount.value = doneCount.value;
        } catch {
          failCount.value++;
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, () => worker()));
    await refreshStorage();

    if (stopFlag) {
      statusText.value = isVi.value
        ? 'Đã tạm dừng. Bấm Tải để tiếp tục từ chỗ đã dừng.'
        : 'Paused. Press Download to resume where you left off.';
    } else if (failCount.value > 0) {
      statusText.value = isVi.value
        ? `Hoàn tất với ${failCount.value} tệp lỗi. Bấm Tải lại để bù.`
        : `Finished with ${failCount.value} failed files. Press Download again to retry.`;
    } else {
      statusText.value = isVi.value
        ? 'Đã tải xong toàn bộ gói ngoại tuyến!'
        : 'Full offline package downloaded!';
    }
  } finally {
    isDownloading.value = false;
  }
}

function pauseDownload() {
  stopFlag = true;
}

async function clearPack() {
  if (!supported.value || !manifest.value || isDownloading.value) return;
  const cacheName = manifest.value.cacheName || 'apapsy-media-v1';
  await caches.delete(cacheName);
  cachedCount.value = 0;
  doneCount.value = 0;
  failCount.value = 0;
  statusText.value = isVi.value
    ? 'Đã xóa bộ nhớ âm thanh và hình ảnh ngoại tuyến.'
    : 'Offline audio and image cache cleared.';
  await refreshStorage();
}

function setScope(scope) {
  if (isDownloading.value) return;
  selected.value = scope;
  statusText.value = '';
  refreshCachedCount();
}

onMounted(loadManifest);
onUnmounted(() => { stopFlag = true; });
</script>

<template>
  <section id="offline" class="offline-pack">
    <div class="offline-head">
      <div>
        <h3>{{ isVi ? 'Tải ngoại tuyến đầy đủ (Tùy chọn)' : 'Full offline download (Optional)' }}</h3>
        <p class="offline-sub">
          {{ isVi
            ? 'Mặc định văn bản và công thức đã dùng được ngoại tuyến, còn âm thanh và ảnh sẽ tải theo nhu cầu khi bạn bấm xem/nghe. Nếu thiết bị đủ dung lượng, bạn có thể tải trước toàn bộ về máy.'
            : 'By default, text and formulas work offline while audio and images load on demand. If your device has enough space, you can download everything in advance.' }}
        </p>
      </div>
    </div>

    <p v-if="!supported" class="offline-warn">
      {{ isVi
        ? 'Trình duyệt hiện tại không hỗ trợ Cache API để tải gói ngoại tuyến.'
        : 'This browser does not support Cache API for offline package downloads.' }}
    </p>
    <p v-else-if="loadError" class="offline-warn">{{ loadError }}</p>

    <template v-else-if="manifest">
      <div class="offline-scopes" role="group" :aria-label="isVi ? 'Chọn gói tải' : 'Select package'">
        <button type="button" :class="{ on: selected === 'all' }" :disabled="isDownloading" @click="setScope('all')">
          {{ isVi ? 'Tất cả' : 'All' }} ({{ formatMB(manifest.totalBytes) }})
        </button>
        <button type="button" :class="{ on: selected === 'audio' }" :disabled="isDownloading" @click="setScope('audio')">
          {{ isVi ? 'Chỉ âm thanh' : 'Audio only' }} ({{ manifest.audioCount.toLocaleString() }} · {{ formatMB(manifest.audioBytes) }})
        </button>
        <button type="button" :class="{ on: selected === 'images' }" :disabled="isDownloading" @click="setScope('images')">
          {{ isVi ? 'Chỉ hình ảnh' : 'Images only' }} ({{ manifest.imageCount.toLocaleString() }} · {{ formatMB(manifest.imageBytes) }})
        </button>
      </div>

      <div class="offline-meta">
        <span>
          {{ isVi ? 'Đã lưu:' : 'Cached:' }}
          <strong>{{ cachedCount.toLocaleString() }} / {{ totalCount.toLocaleString() }}</strong>
        </span>
        <span v-if="freeBytes != null">
          {{ isVi ? 'Dung lượng trống ước tính:' : 'Estimated free space:' }}
          <strong>{{ formatMB(freeBytes) }}</strong>
        </span>
      </div>

      <p v-if="lowSpaceWarning" class="offline-warn">
        {{ isVi
          ? 'Cảnh báo: dung lượng trống trên thiết bị có vẻ sắp hết, cân nhắc chọn gói nhỏ hơn hoặc giải phóng bộ nhớ trước khi tải.'
          : 'Warning: available storage looks low. Consider a smaller package or freeing up space first.' }}
      </p>

      <div class="offline-bar" role="progressbar" :aria-valuenow="progressPct" aria-valuemin="0" aria-valuemax="100">
        <div class="offline-bar-fill" :style="{ width: progressPct + '%' }"></div>
      </div>

      <div class="offline-actions">
        <button v-if="!isDownloading" type="button" class="offline-btn primary" @click="startDownload">
          {{ cachedCount > 0 && cachedCount < totalCount
            ? (isVi ? 'Tiếp tục tải' : 'Resume download')
            : (isVi ? 'Tải về thiết bị' : 'Download to device') }}
        </button>
        <button v-else type="button" class="offline-btn" @click="pauseDownload">
          {{ isVi ? 'Tạm dừng' : 'Pause' }}
        </button>
        <button type="button" class="offline-btn danger" :disabled="isDownloading || cachedCount === 0" @click="clearPack">
          {{ isVi ? 'Xóa gói ngoại tuyến' : 'Clear offline cache' }}
        </button>
        <span class="offline-pct">{{ progressPct }}%</span>
      </div>

      <p v-if="statusText" class="offline-status">{{ statusText }}</p>
    </template>
  </section>
</template>
