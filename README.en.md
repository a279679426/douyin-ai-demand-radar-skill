# Douyin Demand Cards

[简体中文](README.md) · **English** · [Project details](https://a279679426.github.io/en/douyin-ai-demand-radar-skill.html) · [Read the guide](https://a279679426.github.io/en/guide-douyin-ai-demand-radar.html)

## How do I grade a single buyer signal separately from evidence of wider demand?

Distinguish one person's problem from a recurring audience need. Record supporting observations, counterevidence and the next decision on each card.

A single comment supports one person’s stated intent. Grade the wider evidence separately and look for independent users with the same problem.

The sample passed. Removing group_evidence produced a missing-field error. This validates structure only.

## Validate a demand card

Create `card.md` using the schema. Fill in the platform, date and evidence levels in the front matter. The validator reads local files only.

```sh
python3 scripts/validate_demand_card.py card.md
```

Use douyin for the platform and an ID such as DY-20261201-001. Keep the five Chinese headings from the schema. The validator lists omissions or prints OK.

## Minimal card

Save this fictional example as `card.md`. The validator requires the Chinese section headings.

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

## Usage notes

Validation covers structure. A reviewer still needs to check the quotes, strength of group evidence and suitability for a demo.

## Files and resources

[SKILL.md](SKILL.md) · [references/demand-card-schema.md](references/demand-card-schema.md) · [references/evidence-model.md](references/evidence-model.md) · [scripts/validate_demand_card.py](scripts/validate_demand_card.py)
