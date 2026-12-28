# 抖音 AI 需求卡工作流

**简体中文** · [English](README.en.md)

把「有人提到这个问题」和「一群人愿意解决这个问题」分开记录，为每个判断保留证据、反证和下一步。

## 验证一张需求卡

按需求卡规范创建 `card.md`，在文首填写平台、日期和证据等级。下面的校验只读取本地文件。

```sh
python3 scripts/validate_demand_card.py card.md
```

平台填写 douyin，编号可用 DY-20261201-001。保留模板中的五个中文标题。缺字段时脚本会列出问题，通过后显示 OK。

## 最小样例

将以下内容保存为 `card.md`。示例为虚构场景。

```markdown
---
id: DY-20261201-001
platform: douyin
creator: demo
status: candidate
demand_certainty: D1
group_evidence: B0
ai_fit: A1
showcase_fit: medium
decision: collect-evidence
last_updated: 2026-12-01
---
## 一句话真实需求
从一周评论中找出反复出现的问题。
## 最强证据
一位创作者描述了手工分类的过程。
## 判断
先用十条模拟评论试做一次分类。
## 反证与未知
尚未确认其他人有相同需求。
## 来源
虚构示例 / Fictional example
```

## 使用说明

校验只覆盖格式。原话是否准确、群体证据是否充分、是否适合做演示，仍需逐条判断。

## 相关文件

[SKILL.md](SKILL.md) · [references/demand-card-schema.md](references/demand-card-schema.md) · [references/evidence-model.md](references/evidence-model.md) · [scripts/validate_demand_card.py](scripts/validate_demand_card.py)
