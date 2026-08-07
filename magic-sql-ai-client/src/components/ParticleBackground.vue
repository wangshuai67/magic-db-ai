<template>
  <canvas v-show="show" ref="canvasRef" class="particle-canvas" />
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useUiStore } from '../stores/ui'

const ui = useUiStore()
const canvasRef = ref<HTMLCanvasElement>()
const show = computed(() => ui.wallpaper === 'particles')

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
}

let particles: Particle[] = []
let rafId = 0
let w = 0
let h = 0

function resize() {
  const canvas = canvasRef.value
  if (!canvas) return
  w = canvas.width = window.innerWidth
  h = canvas.height = window.innerHeight
}

function createParticles() {
  const count = Math.min(100, Math.floor((w * h) / 18000))
  particles = []
  for (let i = 0; i < count; i++) {
    particles.push({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.35,
      vy: (Math.random() - 0.5) * 0.35,
      size: Math.random() * 1.2 + 0.5,
      alpha: Math.random() * 0.35 + 0.15,
    })
  }
}

function draw() {
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.clearRect(0, 0, w, h)

  const isDark = ui.theme === 'dark'
  const lineBase = isDark ? '255, 255, 255' : '0, 0, 0'
  const dotBase = isDark ? '180, 210, 255' : '60, 80, 120'
  const accentRgb = isDark ? '91, 154, 255' : '75, 135, 255'

  // 连线
  for (let i = 0; i < particles.length; i++) {
    for (let j = i + 1; j < particles.length; j++) {
      const dx = particles[i].x - particles[j].x
      const dy = particles[i].y - particles[j].y
      const dist = Math.sqrt(dx * dx + dy * dy)
      if (dist < 130) {
        const alpha = (1 - dist / 130) * 0.12
        ctx.beginPath()
        ctx.strokeStyle = `rgba(${lineBase}, ${alpha})`
        ctx.lineWidth = 0.7
        ctx.moveTo(particles[i].x, particles[i].y)
        ctx.lineTo(particles[j].x, particles[j].y)
        ctx.stroke()
      }
    }
  }

  // 粒子
  for (let idx = 0; idx < particles.length; idx++) {
    const p = particles[idx]
    p.x += p.vx
    p.y += p.vy
    if (p.x < -10) p.x = w + 10
    if (p.x > w + 10) p.x = -10
    if (p.y < -10) p.y = h + 10
    if (p.y > h + 10) p.y = -10

    // 主粒子
    ctx.beginPath()
    ctx.fillStyle = `rgba(${dotBase}, ${p.alpha})`
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
    ctx.fill()

    // 发光效果（每第 5 个粒子带强调色微光）
    if (idx % 5 === 0) {
      ctx.beginPath()
      ctx.fillStyle = `rgba(${accentRgb}, ${p.alpha * 0.35})`
      ctx.arc(p.x, p.y, p.size * 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  rafId = requestAnimationFrame(draw)
}

function start() {
  resize()
  createParticles()
  draw()
}

function stop() {
  cancelAnimationFrame(rafId)
}

watch(show, (val) => {
  if (val) {
    start()
  } else {
    stop()
  }
})

onMounted(() => {
  window.addEventListener('resize', resize)
  if (show.value) start()
})

onUnmounted(() => {
  window.removeEventListener('resize', resize)
  stop()
})
</script>

<style scoped>
.particle-canvas {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
}
</style>
