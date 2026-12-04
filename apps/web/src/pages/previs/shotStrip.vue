<template>
  <div class="shotStrip" role="group" aria-label="示例机位预览">
    <div class="shotTrack">
      <button v-for="(shot, index) in shots" :key="shot.name" class="shotCard" type="button"
        :class="{ active: index === selected }" :aria-pressed="index === selected" @click="selected = index">
        <stageScene :shot="shot" />
        <span class="shotLabel">{{ shot.name }}</span>
      </button>
    </div>
    <div class="timeline" :style="{ '--shotProgress': `${(selected + 0.5) / shots.length * 100}%` }">
      <span class="playhead">{{ shots[selected]?.time }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import stageScene from "./stageScene.vue";

type Shot = InstanceType<typeof stageScene>["$props"]["shot"] & { name: string; time: string };
const shots: Shot[] = [
  { name: "01 中景", time: "00:00:00", target: [650, 818, 10], distance: 200, elevation: 12, azimuth: 30, focal: 1.5 },
  { name: "02 近景", time: "00:00:04", target: [636, 812, 15], distance: 56, elevation: 6, azimuth: -35, focal: 1.7 },
  { name: "03 全景", time: "00:00:08", target: [620, 770, 40], distance: 1000, elevation: 28, azimuth: 30, focal: 1.5, rig: true },
  { name: "04 仰拍", time: "00:00:12", target: [700, 640, 110], distance: 330, elevation: -18, azimuth: 20, focal: 1.4 },
  { name: "05 跟拍", time: "00:00:16", target: [650, 820, 10], distance: 260, elevation: 8, azimuth: 90, focal: 1.5 },
];
const selected = ref(2);
</script>

<style scoped lang="scss">
.shotStrip {
  margin-bottom: 22px;

  .shotTrack {
    display: flex;
    align-items: center;
    gap: clamp(6px, 1.2vw, 14px);
    padding: 4px 3px;

    .shotCard {
      position: relative;
      flex: 1 1 0;
      min-width: 0;
      aspect-ratio: 16 / 9;
      padding: 0;
      overflow: hidden;
      border: 1px solid var(--homeLine);
      border-radius: var(--indexCardRadius);
      background: linear-gradient(165deg, var(--homeBg), var(--homeRaised));
      opacity: 0.72;
      cursor: pointer;

      &:hover, &:focus-visible, &.active { opacity: 1; }
      &:focus-visible, &.active { border-color: var(--homeAccent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--homeAccent) 24%, transparent); }
      &.active { flex-grow: 1.3; }

      .shotLabel {
        position: absolute;
        inset: auto auto 6px 6px;
        max-width: calc(100% - 12px);
        overflow: hidden;
        padding: 2px 5px;
        border-radius: 3px;
        background: rgb(0 0 0 / 65%);
        color: #fff;
        font-size: 10px;
        font-weight: 600;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }
  }

  .timeline {
    position: relative;
    height: 28px;
    margin: 5px 0 0;
    background:
      repeating-linear-gradient(90deg, var(--homeLine) 0 1px, transparent 1px 48px) left top / 100% 9px no-repeat,
      repeating-linear-gradient(90deg, var(--homeLine) 0 1px, transparent 1px 12px) left top / 100% 5px no-repeat;

    .playhead {
      position: absolute;
      left: var(--shotProgress);
      top: 12px;
      transform: translateX(-50%);
      padding: 1px 7px;
      border-radius: 99px;
      background: var(--homeAccent);
      color: var(--indexAccentText);
      font-size: 10px;
      line-height: 1.5;
      font-variant-numeric: tabular-nums;

      &::before { position: absolute; bottom: 100%; left: 50%; width: 1px; height: 12px; background: var(--homeAccent); content: ""; }
    }
  }

  @media (max-width: 560px) {
    .shotTrack .shotCard .shotLabel { inset: auto auto 2px 2px; max-width: calc(100% - 4px); padding-inline: 3px; font-size: 9px; }
  }
}
</style>
