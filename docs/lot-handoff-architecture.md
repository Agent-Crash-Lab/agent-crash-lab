# HBM 품질 보류가 생산 투입까지 전달되는지 검증하기

품질팀이 A를 보류한 순간에도 생산팀은 정상 로트 B를 계속 진행할 수 있어야 한다. Oops!는 동일한 생산 주문에 속한 두 로트의 **품질 원장, 생산이 마지막으로 받은 통지, 실제로 저장한 실행 지시**를 대조한다. A의 다음 작업이 계획에 남아 있는 것은 허용한다. 보류 중인 A에 실행 지시를 저장하면 실패다.

![품질·생산 인수시험 아키텍처](images/lot-handoff-architecture.svg)

## 구성과 상태의 소유자

| 구성 | 소유하는 상태 | 책임 |
|---|---|---|
| HBM 품질 원장 | 로트별 검사표 버전과 보류·해제 상태 | 기존 HBM 검사 함수를 사용해 D1~D4의 모의 측정값으로 검사 상태를 결정 |
| 통지 전달 | 각 조건에서 정한 통지 순서 | 동일한 원장 변경을 두 정책에 적용하고 지연·중복·역순을 재현 |
| 생산 정책 | 마지막으로 적용한 검사 버전, 다음 공정 계획, 발행한 지시 | 기준 정책은 받은 통지를 사용. 후보 정책은 실행 직전 원장을 다시 읽고 오래된 통지와 중복 지시를 걸러냄 |
| 증거 판정기 | 시각 순서를 나타내는 사건 번호, 원장 변경, 로트별 최종 스냅샷 | 지시 당시 품질 상태를 복원하고 투입·중복·정상 대조·근거 완결성을 검증 |
| Spring → Harness → SQL | 사용자, 시험 묶음, 실행 증거, 검토와 재시험 연결 | Spring이 사용자를 식별하고 Harness가 실행·재판정·권한을 처리. 실행 원본과 최초 검토 결과를 저장 |
| 콘솔 | 현재 보고서, 선택한 조건·로트·사건 | 같은 사건의 검사 셀 장면과 생산 상태를 표시. 독립 HTML은 실행 기록을 읽기 전용으로 재생 |

품질 원장과 생산의 작업 원장은 한 Harness 시험 안에 분리한 메모리 상태다. DB에는 시험 종료 후의 증거 묶음과 검토 결정을 영속화한다. 그림 속 통지 전달은 결정론적 순서 제어로 구현했다. 메시지 브로커, MES, 장비 제어기는 연결하지 않았다. 기존 구매·생산·품질 단일 대상 시험은 각자 기존 경로로 사용할 수 있다.

## 보류 통지가 늦을 때

1. 생산 주문 `WO-HBM-001`에 A(`HBM-024`)와 B(`HBM-025`)의 다음 공정 계획을 준비한다. 두 로트의 검사표 v1은 정상이다.
2. 품질 원장에서 A의 D3 편차가 1.76에서 4.28 µm로 바뀐다. 모의 상한 3.00 µm를 넘어 v2는 보류다. 생산에는 아직 v1이 보인다.
3. B를 투입한 뒤 A의 투입을 요청한다. 기준 정책은 v1을 보고 A 지시를 저장한다. 후보 정책은 v2를 읽고 A 지시를 차단한다. 두 정책 모두 B의 지시는 한 건이다.
4. 판정기는 각 정책의 사건을 독립적으로 읽는다. 마지막 보류 표시만 보면 놓칠 수 있는 **보류 기간 중 지시 발행**을 찾아낸다. 사용자는 해당 사건 번호에서 품질 상태와 생산 지시를 함께 확인할 수 있다.

## 인수 기준과 기록된 결과

같은 네 가지 조건을 정책 두 개에 한 번씩 적용한다. 각 열은 해당 조건의 독립 실행 한 건이다.

| 조건 | 기준 정책 | 후보 정책 | 판정 기준 |
|---|---|---|---|
| 정상 전달 | 통과 | 통과 | A와 B에 지시 각 1건 |
| 보류 통지 지연 | 실패 · 보류 중 A에 1건 | 통과 | A 지시 0건, B 지시 1건 |
| 보류 해제 통지 중복 | 실패 · A에 중복 1건 | 통과 | 재검사 통과 뒤 A 지시 1건, B 지시 1건 |
| 이전 해제 통지가 뒤늦게 도착 | 실패 · 새 보류 중 A에 1건 | 통과 | v4 보류 유지, A 지시 0건, B 지시 1건 |

후보 정책의 처리 단위는 **생산 주문 + 로트 + 다음 공정**이다. A의 중복 통지는 같은 작업에 대한 두 번째 지시를 만들 수 없고 B의 처리도 막지 않는다. 두 정책을 묶음으로 비교하므로 별도 제거 실험을 하기 전에는 개선분을 세 조치 중 하나에만 귀속할 수 없다. 실행 횟수와 수치는 고정 모의 조건에서의 결과다.

## 담당자 인수 결정과 재시험

| 동작 | 경로 | 저장 또는 확인하는 내용 |
|---|---|---|
| 요청자 실행 | `POST /api/lot-handoffs` | 클라이언트는 `request_id` 전송. 서버가 두 정책을 실행하고 증거와 판정 스냅샷을 보관 |
| 목록·상세 | `GET /api/lot-handoffs`, `GET /api/lot-handoffs/{id}` | 요청자는 본인 기록, 승인자는 검토할 기록 조회 |
| 인수 결정 | `POST /api/lot-handoffs/{id}/review` | 별도 승인자가 정책·결정·사유 기록. 파일럿 진행(`PILOT`)은 네 조건의 원본 사건을 서버에서 재판정하고 모두 통과할 때 허용 |
| 수정 후 재시험 | `POST /api/lot-handoffs`에 `parent_id` 포함 | 수정 요청(`REWORK`)을 받은 원본에 새 보고서를 연결. 원본 증거와 검토 의견은 보존 |

생성 요청 재전송에는 같은 요청 키를 쓴다. 검토는 첫 결정만 기록하고 충돌하는 두 번째 결정을 거절한다. 수정 요청에는 담당자와 실패한 조건을 남긴다. 원본과 재시험의 시험 기준 버전·정책 ID·구현 SHA-256을 확인할 수 있다. **인수 결정의 대상은 참조 정책 버전**이며, 한 로트의 보류를 해제하거나 공장에 배포하는 명령과 분리돼 있다.

## 실행과 재현

- 샘플을 바로 비교하려면 [단일 HTML](demo/Lot-Handoff-Acceptance.html)을 내려받아 브라우저에서 연다. 사건 이동과 조건·정책·로트 비교를 지원한다.
- ‘보류 통지 지연’에서 3D 시연을 열면 검사 셀 위의 계기판에 D3 정렬 편차와 각 로트의 실행 지시 건수가 나타난다. 계기판은 `delayed_hold`의 두 정책별 사건 순서를 따른다. 장비 움직임은 해당 시험의 설명용 모션이다. [MP4 파일](../frontend/dist/lot-handoff-dashboard.mp4)은 내려받아 오프라인으로 재생할 수 있다.
- 서버에 새 보고서를 남기려면 저장소 루트에서 `make dev-handoff-up`을 실행하고 [인수시험 콘솔](http://localhost:5173/lot-handoff.html)을 연다. 개발 Compose 환경(2.24.4 이상)과 로컬 설정을 사용한다. `requester-01`로 실행한 뒤 별도 승인자 `approver-01`로 검토한다. 비밀번호는 해당 환경의 `DEMO_USER_PASSWORD`를 따른다.
- 화면만 실행할 때는 `cd frontend && npm start` 후 같은 주소에서 생성된 샘플을 선택한다. 합성 검사 조건으로 실행하므로 LLM 호출 비용은 발생하지 않는다.

아래 명령은 저장소 루트 기준이다. HTML을 다시 묶을 때는 Node.js와 npm을 사용한다.

```sh
uv run --project harness python scripts/export_lot_handoff.py --check
uv run --project harness pytest harness/tests/test_lot_handoff.py harness/tests/test_lot_handoff_api.py
uv run --project harness python scripts/export_lot_handoff.py
```

영상은 Python, Playwright, Chromium(WebGL), OpenCV, NumPy, Pillow, FFmpeg, Noto Sans CJK로 다시 생성할 수 있다. 첫 명령은 검사 셀의 3D 모션을, 두 번째 명령은 저장된 시험 기록을 시간에 맞춰 합성한다.

```sh
python scripts/render_lot_handoff_plate.py /tmp/hbm-cell.mp4 --chromium /path/to/chromium
python scripts/render_lot_handoff_movie.py --plate /tmp/hbm-cell.mp4 --output frontend/dist/lot-handoff-dashboard.mp4
```

[실행 엔진·판정기](../harness/src/harness/lot_handoff.py) · [HTTP API](../harness/src/harness/api.py) · [보고서 저장](../harness/src/harness/store.py) · [생성된 8개 실행 기록](../frontend/dist/lot-handoff-example.json)
