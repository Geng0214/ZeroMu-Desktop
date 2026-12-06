<template>
  <section class="poseInspector" aria-label="人物姿态">
    <h3>人物姿态</h3>
    <label class="jointChoice">关节<select v-model="joint" :disabled="disabled"><option v-for="item in legacyMannequinJoints" :key="item" :value="item">{{ labels[item] }}</option></select></label>
    <div class="jointAngles" role="group" aria-label="关节角度">
      <label v-for="axis in axes" :key="axis">{{ axis.toUpperCase() }}<input type="number" :value="angle(axis)" min="-180" max="180" step="any" :disabled="disabled" :aria-label="`关节 ${axis.toUpperCase()} 轴角度（度）`" @change="updateAngle(axis, $event)" /></label>
    </div>
    <label class="jointVisibility"><input type="checkbox" :checked="!shape.hiddenParts?.includes(joint)" :disabled="disabled" @change="updateVisibility" />显示部位</label>
  </section>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { legacyMannequinJoints, type LegacyMannequinJoint, type LegacyShape } from "./legacySceneObjectDocument";

const props = defineProps<{ shape: LegacyShape; disabled: boolean }>();
const emit = defineEmits<{ update: [shape: LegacyShape] }>();
const joint = ref<LegacyMannequinJoint>("rightShoulder");
const axes = ["x", "y", "z"] as const;
const labels: Record<LegacyMannequinJoint, string> = {
  hips: "骨盆", spine: "躯干", neck: "颈部", head: "头部",
  leftShoulder: "左肩", leftElbow: "左肘", leftWrist: "左腕", rightShoulder: "右肩", rightElbow: "右肘", rightWrist: "右腕",
  leftHip: "左髋", leftKnee: "左膝", leftAnkle: "左踝", rightHip: "右髋", rightKnee: "右膝", rightAnkle: "右踝",
};

function angle(axis: typeof axes[number]) {
  const radians = props.shape.pose?.[joint.value]?.[axis] ?? 0;
  return Math.round(Math.atan2(Math.sin(radians), Math.cos(radians)) * 18000 / Math.PI) / 100;
}

function updateAngle(axis: typeof axes[number], event: Event) {
  const input = event.target as HTMLInputElement;
  if (props.disabled || !input.checkValidity() || !Number.isFinite(input.valueAsNumber)) {
    input.value = String(angle(axis));
    return;
  }
  const pose = props.shape.pose;
  const rotation = { x: 0, y: 0, z: 0, ...pose?.[joint.value], [axis]: input.valueAsNumber * Math.PI / 180 };
  emit("update", { ...props.shape, pose: { ...pose, [joint.value]: rotation } });
}

function updateVisibility(event: Event) {
  if (props.disabled) return;
  const hiddenParts = new Set(props.shape.hiddenParts);
  if ((event.target as HTMLInputElement).checked) hiddenParts.delete(joint.value);
  else hiddenParts.add(joint.value);
  emit("update", { ...props.shape, hiddenParts: [...hiddenParts] });
}
</script>

<style scoped lang="scss">
.poseInspector {
  display: grid;
  gap: 8px;
  padding: 12px 0;
  .jointChoice, .jointVisibility { display: flex; align-items: center; gap: 8px; }
  .jointChoice select { flex: 1; }
  .jointAngles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; label { display: grid; gap: 4px; } }
  input[type="number"], select {
    min-width: 0;
    width: 100%;
    min-height: 30px;
    padding: 3px 6px;
    border: 1px solid var(--el-border-color);
    border-radius: 6px;
    background: var(--studioControlBackground);
    color: var(--el-text-color-primary);
  }
}
</style>
