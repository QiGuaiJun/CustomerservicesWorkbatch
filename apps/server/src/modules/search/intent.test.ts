import { describe, expect, it } from "vitest";
import { hasMedicalIntent } from "./intent";

describe("hasMedicalIntent", () => {
  it("识别孕妇相关问法", () => {
    expect(hasMedicalIntent("孕妇可以吃吗")).toBe(true);
    expect(hasMedicalIntent("怀孕期间能服用吗")).toBe(true);
    expect(hasMedicalIntent("备孕可以吃吗")).toBe(true);
    expect(hasMedicalIntent("哺乳期能喝吗")).toBe(true);
  });

  it("识别儿童与用量相关问法", () => {
    expect(hasMedicalIntent("儿童可以吃吗")).toBe(true);
    expect(hasMedicalIntent("孩子用量多少")).toBe(true);
    expect(hasMedicalIntent("剂量怎么控制")).toBe(true);
  });

  it("识别副作用与相互作用相关问法", () => {
    expect(hasMedicalIntent("长期服用有没有副作用")).toBe(true);
    expect(hasMedicalIntent("会不会有不良反应")).toBe(true);
    expect(hasMedicalIntent("能和别的药一起吃吗")).toBe(true);
    expect(hasMedicalIntent("有没有禁忌")).toBe(true);
    expect(hasMedicalIntent("肝肾不好能吃吗")).toBe(true);
    expect(hasMedicalIntent("过敏体质能吃吗")).toBe(true);
  });

  it("物流与售后问题不触发医疗模式", () => {
    expect(hasMedicalIntent("下单后多久发货")).toBe(false);
    expect(hasMedicalIntent("支持七天无理由退货吗")).toBe(false);
    expect(hasMedicalIntent("怎么开发票")).toBe(false);
    expect(hasMedicalIntent("保质期多久")).toBe(false);
  });
});
