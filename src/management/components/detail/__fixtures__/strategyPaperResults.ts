// Viewer responses from Pantheon PR #8954, test_strategy_paper_results._get
// using hosted_paper_accounts_20261215.json. No runtime seed or fallback.
import type { StrategyPaperResults } from "@/lib/bff-v1";

export const paper0050 = {
  "data": {
    "strategy_id": "strategy-rt-3b65a843",
    "status": "ok",
    "reason": null,
    "account": {
      "initial_cash": 100000.0,
      "cash": 116455.28419624998,
      "realized_pnl": 16614.850000000002,
      "total_costs": 159.56580375,
      "fill_count": 8,
      "currency": "TWD"
    },
    "fills": [
      {
        "trade_session": "2026-12-03",
        "booked_at": "2026-12-03T23:36:20Z",
        "side": "SELL",
        "symbol": "0050.TWSE",
        "instrument_id": "eq:0050",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 215.0,
        "price": 97.1,
        "multiplier": 1.0,
        "notional": 20876.5,
        "fee": 29.749012500000003,
        "tax": 20.8765,
        "cost_recorded": true,
        "journey_id": "tj_0c5bb725-7a5c-52aa-a9b5-e47385993cd9"
      },
      {
        "trade_session": "2026-11-27",
        "booked_at": "2026-11-28T06:18:23Z",
        "side": "BUY",
        "symbol": "0050.TWSE",
        "instrument_id": "eq:0050",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 215.0,
        "price": 92.8,
        "multiplier": 1.0,
        "notional": 19952.0,
        "fee": 28.4316,
        "tax": 0.0,
        "cost_recorded": true,
        "journey_id": "tj_75530a71-08b0-5cd4-bbb1-9acd500db7c0"
      },
      {
        "trade_session": "2026-11-23",
        "booked_at": "2026-11-23T23:34:52Z",
        "side": "SELL",
        "symbol": "0050.TWSE",
        "instrument_id": "eq:0050",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 1.0,
        "price": 84.4,
        "multiplier": 1.0,
        "notional": 84.4,
        "fee": 0.12027000000000002,
        "tax": 0.0844,
        "cost_recorded": true,
        "journey_id": "tj_4d75b61f-a721-5fce-8205-965d02af194e"
      },
      {
        "trade_session": "2026-11-19",
        "booked_at": "2026-11-19T23:46:17Z",
        "side": "BUY",
        "symbol": "0050.TWSE",
        "instrument_id": "eq:0050",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 1.0,
        "price": 94.05,
        "multiplier": 1.0,
        "notional": 94.05,
        "fee": 0.13402125,
        "tax": 0.0,
        "cost_recorded": true,
        "journey_id": "tj_8368698e-b362-5ee1-8de3-4f8464cbafcc"
      },
      {
        "trade_session": "2026-11-16",
        "booked_at": "2026-11-16T06:43:53Z",
        "side": "SELL",
        "symbol": "0050.TWSE",
        "instrument_id": "ssf:SRF:202611",
        "instrument_kind": "stock_future",
        "contract_month": "202611",
        "quantity": 2.0,
        "price": 102.5,
        "multiplier": 1000.0,
        "notional": 205000.0,
        "fee": 16.0,
        "tax": 4.1,
        "cost_recorded": true,
        "journey_id": "tj_625afe6e-d7d5-5bbf-81ff-04b4cfcf39d0"
      },
      {
        "trade_session": "2026-11-13",
        "booked_at": "2026-11-13T11:01:23Z",
        "side": "BUY",
        "symbol": "0050.TWSE",
        "instrument_id": "ssf:SRF:202611",
        "instrument_kind": "stock_future",
        "contract_month": "202611",
        "quantity": 2.0,
        "price": 101.1,
        "multiplier": 1000.0,
        "notional": 202200.0,
        "fee": 16.0,
        "tax": 4.044,
        "cost_recorded": true,
        "journey_id": "tj_28384d70-915e-5e5c-99c8-e2280dcd4840"
      },
      {
        "trade_session": "2026-11-12",
        "booked_at": "2026-11-12T22:01:23Z",
        "side": "SELL",
        "symbol": "0050.TWSE",
        "instrument_id": "ssf:SRF:202611",
        "instrument_kind": "stock_future",
        "contract_month": "202611",
        "quantity": 2.0,
        "price": 103.55,
        "multiplier": 1000.0,
        "notional": 207100.0,
        "fee": 16.0,
        "tax": 4.142,
        "cost_recorded": true,
        "journey_id": "tj_e694c00e-b542-507d-9e19-56bde6059ef1"
      },
      {
        "trade_session": "2026-11-10",
        "booked_at": "2026-11-10T07:01:46Z",
        "side": "BUY",
        "symbol": "0050.TWSE",
        "instrument_id": "ssf:SRF:202611",
        "instrument_kind": "stock_future",
        "contract_month": "202611",
        "quantity": 2.0,
        "price": 97.1,
        "multiplier": 1000.0,
        "notional": 194200.0,
        "fee": 16.0,
        "tax": 3.884,
        "cost_recorded": true,
        "journey_id": "tj_2c054286-acd5-5444-80bc-d0d922962bd0"
      }
    ],
    "fills_total": 8,
    "fills_truncated": false,
    "costs": {
      "fee_total": 122.434904,
      "securities_tax_total": 20.9609,
      "futures_tax_total": 16.17,
      "other_tax_total": 0.0,
      "cost_total": 159.565804,
      "fills_without_cost_count": 0,
      "avg_fee_bps": 1.441247,
      "matches_ledger": true,
      "history_fill_count": 8,
      "ledger_total_costs": 159.56580375,
      "ledger_fill_count": 8
    },
    "slippage": {
      "status": "not_modeled",
      "value_bps": null,
      "reason": "paper fills execute at the reference price; slippage is not modelled"
    },
    "equity": {
      "series": [
        {
          "session": "2026-12-03",
          "equity": 116455.28419624998,
          "pnl": 16455.284196,
          "return_on_initial_cash": 0.1645528419624998,
          "null_reason": null
        },
        {
          "session": "2026-12-04",
          "equity": 116455.28419624998,
          "pnl": 16455.284196,
          "return_on_initial_cash": 0.1645528419624998,
          "null_reason": null
        },
        {
          "session": "2026-12-07",
          "equity": 116455.28419624998,
          "pnl": 16455.284196,
          "return_on_initial_cash": 0.1645528419624998,
          "null_reason": null
        },
        {
          "session": "2026-12-08",
          "equity": 116455.28419624998,
          "pnl": 16455.284196,
          "return_on_initial_cash": 0.1645528419624998,
          "null_reason": null
        },
        {
          "session": "2026-12-09",
          "equity": 116455.28419624998,
          "pnl": 16455.284196,
          "return_on_initial_cash": 0.1645528419624998,
          "null_reason": null
        },
        {
          "session": "2026-12-10",
          "equity": 116455.28419624998,
          "pnl": 16455.284196,
          "return_on_initial_cash": 0.1645528419624998,
          "null_reason": null
        },
        {
          "session": "2026-12-11",
          "equity": 116455.28419624998,
          "pnl": 16455.284196,
          "return_on_initial_cash": 0.1645528419624998,
          "null_reason": null
        },
        {
          "session": "2026-12-14",
          "equity": 116455.28419624998,
          "pnl": 16455.284196,
          "return_on_initial_cash": 0.1645528419624998,
          "null_reason": null
        },
        {
          "session": "2026-12-15",
          "equity": 116455.28419624998,
          "pnl": 16455.284196,
          "return_on_initial_cash": 0.1645528419624998,
          "null_reason": null
        }
      ],
      "series_start": "2026-12-03",
      "series_start_reason": "Equity before 2026-12-03 was computed on books reset at each binding replacement; the ledger owner decided on 2026-12-06 not to repair it, so the series starts 2026-12-03.",
      "excluded_row_count": 7,
      "invalid_row_count": 0,
      "valued_row_count": 9,
      "unvalued_row_count": 0
    }
  },
  "meta": {
    "snapshot_at": "2026-12-15T08:25:00Z",
    "surface": "strategy_specs",
    "surface_key": "strategy_paper_results",
    "dataset": "strategy_specs",
    "surfaces": {
      "paper_account_history": {
        "status": "ok",
        "source": "telemetry_paper_account_history"
      },
      "paper_runtime_summary": {
        "status": "ok",
        "source": "telemetry_runtime_summaries"
      }
    }
  }
} satisfies StrategyPaperResults;

export const paper2330 = {
  "data": {
    "strategy_id": "strategy-rt-ad81501b",
    "status": "ok",
    "reason": null,
    "account": {
      "initial_cash": 100000.0,
      "cash": 101905.27712500001,
      "realized_pnl": 1995.0,
      "total_costs": 89.722875,
      "fill_count": 8,
      "currency": "TWD"
    },
    "fills": [
      {
        "trade_session": "2026-12-07",
        "booked_at": "2026-12-07T23:35:59Z",
        "side": "SELL",
        "symbol": "2330.TWSE",
        "instrument_id": "eq:2330",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 6.0,
        "price": 2215.0,
        "multiplier": 1.0,
        "notional": 13290.0,
        "fee": 18.93825,
        "tax": 39.87,
        "cost_recorded": true,
        "journey_id": "tj_559d5f5b-afc3-544d-95d3-097b417c5dc2"
      },
      {
        "trade_session": "2026-11-30",
        "booked_at": "2026-11-30T23:38:21Z",
        "side": "BUY",
        "symbol": "2330.TWSE",
        "instrument_id": "eq:2330",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 6.0,
        "price": 2225.0,
        "multiplier": 1.0,
        "notional": 13350.0,
        "fee": 19.02375,
        "tax": 0.0,
        "cost_recorded": true,
        "journey_id": "tj_57d5c248-e83e-5cb5-924c-f1969a52c60c"
      },
      {
        "trade_session": "2026-11-23",
        "booked_at": "2026-11-23T23:34:52Z",
        "side": "SELL",
        "symbol": "2330.TWSE",
        "instrument_id": "eq:2330",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 1.0,
        "price": 1990.0,
        "multiplier": 1.0,
        "notional": 1990.0,
        "fee": 2.83575,
        "tax": 5.97,
        "cost_recorded": true,
        "journey_id": "tj_00ad6034-48d3-59a1-81d8-abe04596778b"
      },
      {
        "trade_session": "2026-11-19",
        "booked_at": "2026-11-19T23:46:17Z",
        "side": "BUY",
        "symbol": "2330.TWSE",
        "instrument_id": "eq:2330",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 1.0,
        "price": 2165.0,
        "multiplier": 1.0,
        "notional": 2165.0,
        "fee": 3.085125,
        "tax": 0.0,
        "cost_recorded": true,
        "journey_id": "tj_e32ead77-ed06-53b5-9807-2416ef98be44"
      },
      {
        "trade_session": "2026-11-16",
        "booked_at": "2026-11-16T06:52:08Z",
        "side": "SELL",
        "symbol": "2330.TWSE",
        "instrument_id": "eq:2330",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 1.0,
        "price": 2215.0,
        "multiplier": 1.0,
        "notional": 2215.0,
        "fee": null,
        "tax": null,
        "cost_recorded": false,
        "journey_id": "tj_29473e86-63ff-5384-bda1-23eef61cebb2"
      },
      {
        "trade_session": "2026-11-13",
        "booked_at": "2026-11-14T07:45:09Z",
        "side": "BUY",
        "symbol": "2330.TWSE",
        "instrument_id": "eq:2330",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 1.0,
        "price": 2350.0,
        "multiplier": 1.0,
        "notional": 2350.0,
        "fee": null,
        "tax": null,
        "cost_recorded": false,
        "journey_id": "tj_45255a29-f124-512a-939c-fc7d3083aac3"
      },
      {
        "trade_session": "2026-11-12",
        "booked_at": "2026-11-12T22:01:22Z",
        "side": "SELL",
        "symbol": "2330.TWSE",
        "instrument_id": "eq:2330",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 43.0,
        "price": 2340.0,
        "multiplier": 1.0,
        "notional": 100620.0,
        "fee": null,
        "tax": null,
        "cost_recorded": false,
        "journey_id": "tj_4555b2fb-2dda-5ba2-9b5c-2053760fb1e6"
      },
      {
        "trade_session": "2026-11-10",
        "booked_at": "2026-11-10T07:01:47Z",
        "side": "BUY",
        "symbol": "2330.TWSE",
        "instrument_id": "eq:2330",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 43.0,
        "price": 2285.0,
        "multiplier": 1.0,
        "notional": 98255.0,
        "fee": null,
        "tax": null,
        "cost_recorded": false,
        "journey_id": "tj_495ada04-9d02-59a8-80cb-16c7d5cdfdb4"
      }
    ],
    "fills_total": 8,
    "fills_truncated": false,
    "costs": {
      "fee_total": 43.882875,
      "securities_tax_total": 45.84,
      "futures_tax_total": 0.0,
      "other_tax_total": 0.0,
      "cost_total": 89.722875,
      "fills_without_cost_count": 4,
      "avg_fee_bps": 14.25,
      "matches_ledger": true,
      "history_fill_count": 8,
      "ledger_total_costs": 89.722875,
      "ledger_fill_count": 8
    },
    "slippage": {
      "status": "not_modeled",
      "value_bps": null,
      "reason": "paper fills execute at the reference price; slippage is not modelled"
    },
    "equity": {
      "series": [
        {
          "session": "2026-12-03",
          "equity": 102564.08537500001,
          "pnl": 2564.085375,
          "return_on_initial_cash": 0.025640853750000095,
          "null_reason": null
        },
        {
          "session": "2026-12-04",
          "equity": 102234.08537500001,
          "pnl": 2234.085375,
          "return_on_initial_cash": 0.022340853750000098,
          "null_reason": null
        },
        {
          "session": "2026-12-07",
          "equity": 101905.27712500001,
          "pnl": 1905.277125,
          "return_on_initial_cash": 0.01905277125000008,
          "null_reason": null
        },
        {
          "session": "2026-12-08",
          "equity": 101905.27712500001,
          "pnl": 1905.277125,
          "return_on_initial_cash": 0.01905277125000008,
          "null_reason": null
        },
        {
          "session": "2026-12-09",
          "equity": 101905.27712500001,
          "pnl": 1905.277125,
          "return_on_initial_cash": 0.01905277125000008,
          "null_reason": null
        },
        {
          "session": "2026-12-10",
          "equity": 101905.27712500001,
          "pnl": 1905.277125,
          "return_on_initial_cash": 0.01905277125000008,
          "null_reason": null
        },
        {
          "session": "2026-12-11",
          "equity": 101905.27712500001,
          "pnl": 1905.277125,
          "return_on_initial_cash": 0.01905277125000008,
          "null_reason": null
        },
        {
          "session": "2026-12-14",
          "equity": 101905.27712500001,
          "pnl": 1905.277125,
          "return_on_initial_cash": 0.01905277125000008,
          "null_reason": null
        },
        {
          "session": "2026-12-15",
          "equity": 101905.27712500001,
          "pnl": 1905.277125,
          "return_on_initial_cash": 0.01905277125000008,
          "null_reason": null
        }
      ],
      "series_start": "2026-12-03",
      "series_start_reason": "Equity before 2026-12-03 was computed on books reset at each binding replacement; the ledger owner decided on 2026-12-06 not to repair it, so the series starts 2026-12-03.",
      "excluded_row_count": 7,
      "invalid_row_count": 0,
      "valued_row_count": 9,
      "unvalued_row_count": 0
    }
  },
  "meta": {
    "snapshot_at": "2026-12-15T08:25:00Z",
    "surface": "strategy_specs",
    "surface_key": "strategy_paper_results",
    "dataset": "strategy_specs",
    "surfaces": {
      "paper_account_history": {
        "status": "ok",
        "source": "telemetry_paper_account_history"
      },
      "paper_runtime_summary": {
        "status": "ok",
        "source": "telemetry_runtime_summaries"
      }
    }
  }
} satisfies StrategyPaperResults;

export const paper2317 = {
  "data": {
    "strategy_id": "strategy-rt-3252fa75",
    "status": "ok",
    "reason": null,
    "account": {
      "initial_cash": 100000.0,
      "cash": 99411.2453125,
      "realized_pnl": -531.0,
      "total_costs": 57.754687499999996,
      "fill_count": 6,
      "currency": "TWD"
    },
    "fills": [
      {
        "trade_session": "2026-12-07",
        "booked_at": "2026-12-07T23:35:59Z",
        "side": "SELL",
        "symbol": "2317.TWSE",
        "instrument_id": "eq:2317",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 45.0,
        "price": 220.0,
        "multiplier": 1.0,
        "notional": 9900.0,
        "fee": 14.1075,
        "tax": 29.7,
        "cost_recorded": true,
        "journey_id": "tj_3588f1e3-8696-5e63-bbda-bc1baced03cc"
      },
      {
        "trade_session": "2026-11-27",
        "booked_at": "2026-11-28T06:18:23Z",
        "side": "BUY",
        "symbol": "2317.TWSE",
        "instrument_id": "eq:2317",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 45.0,
        "price": 217.5,
        "multiplier": 1.0,
        "notional": 9787.5,
        "fee": 13.9471875,
        "tax": 0.0,
        "cost_recorded": true,
        "journey_id": "tj_e6eb7d82-395e-5d0d-95af-6c3b11db53b2"
      },
      {
        "trade_session": "2026-11-16",
        "booked_at": "2026-11-16T06:52:09Z",
        "side": "SELL",
        "symbol": "2317.TWSE",
        "instrument_id": "eq:2317",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 1.0,
        "price": 218.5,
        "multiplier": 1.0,
        "notional": 218.5,
        "fee": null,
        "tax": null,
        "cost_recorded": false,
        "journey_id": "tj_57418ba7-ef37-5015-9b5e-b6423872da89"
      },
      {
        "trade_session": "2026-11-13",
        "booked_at": "2026-11-14T07:45:10Z",
        "side": "BUY",
        "symbol": "2317.TWSE",
        "instrument_id": "eq:2317",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 1.0,
        "price": 241.0,
        "multiplier": 1.0,
        "notional": 241.0,
        "fee": null,
        "tax": null,
        "cost_recorded": false,
        "journey_id": "tj_74b68d0f-eb6b-52a0-a007-9026a6950960"
      },
      {
        "trade_session": "2026-11-12",
        "booked_at": "2026-11-12T22:01:28Z",
        "side": "SELL",
        "symbol": "2317.TWSE",
        "instrument_id": "eq:2317",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 414.0,
        "price": 240.0,
        "multiplier": 1.0,
        "notional": 99360.0,
        "fee": null,
        "tax": null,
        "cost_recorded": false,
        "journey_id": "tj_1be4aad8-0829-5a1e-8bb2-ab88795e095b"
      },
      {
        "trade_session": "2026-11-10",
        "booked_at": "2026-11-10T07:01:48Z",
        "side": "BUY",
        "symbol": "2317.TWSE",
        "instrument_id": "eq:2317",
        "instrument_kind": "cash_share",
        "contract_month": null,
        "quantity": 414.0,
        "price": 241.5,
        "multiplier": 1.0,
        "notional": 99981.0,
        "fee": null,
        "tax": null,
        "cost_recorded": false,
        "journey_id": "tj_182f4ccd-9aa4-5267-b9e7-0a79e68090b8"
      }
    ],
    "fills_total": 6,
    "fills_truncated": false,
    "costs": {
      "fee_total": 28.054688,
      "securities_tax_total": 29.7,
      "futures_tax_total": 0.0,
      "other_tax_total": 0.0,
      "cost_total": 57.754688,
      "fills_without_cost_count": 4,
      "avg_fee_bps": 14.25,
      "matches_ledger": true,
      "history_fill_count": 6,
      "ledger_total_costs": 57.754687499999996,
      "ledger_fill_count": 6
    },
    "slippage": {
      "status": "not_modeled",
      "value_bps": null,
      "reason": "paper fills execute at the reference price; slippage is not modelled"
    },
    "equity": {
      "series": [
        {
          "session": "2026-12-03",
          "equity": 99815.0528125,
          "pnl": -184.947188,
          "return_on_initial_cash": -0.0018494718750000174,
          "null_reason": null
        },
        {
          "session": "2026-12-04",
          "equity": 99590.0528125,
          "pnl": -409.947188,
          "return_on_initial_cash": -0.004099471875000017,
          "null_reason": null
        },
        {
          "session": "2026-12-07",
          "equity": 99411.2453125,
          "pnl": -588.754687,
          "return_on_initial_cash": -0.0058875468749999705,
          "null_reason": null
        },
        {
          "session": "2026-12-08",
          "equity": 99411.2453125,
          "pnl": -588.754687,
          "return_on_initial_cash": -0.0058875468749999705,
          "null_reason": null
        },
        {
          "session": "2026-12-09",
          "equity": 99411.2453125,
          "pnl": -588.754687,
          "return_on_initial_cash": -0.0058875468749999705,
          "null_reason": null
        },
        {
          "session": "2026-12-10",
          "equity": 99411.2453125,
          "pnl": -588.754687,
          "return_on_initial_cash": -0.0058875468749999705,
          "null_reason": null
        },
        {
          "session": "2026-12-11",
          "equity": 99411.2453125,
          "pnl": -588.754687,
          "return_on_initial_cash": -0.0058875468749999705,
          "null_reason": null
        },
        {
          "session": "2026-12-14",
          "equity": 99411.2453125,
          "pnl": -588.754687,
          "return_on_initial_cash": -0.0058875468749999705,
          "null_reason": null
        },
        {
          "session": "2026-12-15",
          "equity": 99411.2453125,
          "pnl": -588.754687,
          "return_on_initial_cash": -0.0058875468749999705,
          "null_reason": null
        }
      ],
      "series_start": "2026-12-03",
      "series_start_reason": "Equity before 2026-12-03 was computed on books reset at each binding replacement; the ledger owner decided on 2026-12-06 not to repair it, so the series starts 2026-12-03.",
      "excluded_row_count": 11,
      "invalid_row_count": 0,
      "valued_row_count": 9,
      "unvalued_row_count": 0
    }
  },
  "meta": {
    "snapshot_at": "2026-12-15T08:25:00Z",
    "surface": "strategy_specs",
    "surface_key": "strategy_paper_results",
    "dataset": "strategy_specs",
    "surfaces": {
      "paper_account_history": {
        "status": "ok",
        "source": "telemetry_paper_account_history"
      },
      "paper_runtime_summary": {
        "status": "ok",
        "source": "telemetry_runtime_summaries"
      }
    }
  }
} satisfies StrategyPaperResults;
