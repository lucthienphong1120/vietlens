package domain

import (
	"encoding/json"
	"time"
)

// Job is a user-requested background job (app.jobs). Params and Result are the stored JSON.
type Job struct {
	ID         int64           `json:"id"`
	Kind       string          `json:"kind"`
	Status     string          `json:"status"`
	Params     json.RawMessage `json:"params"`
	Attempts   int             `json:"attempts"`
	CreatedAt  time.Time       `json:"createdAt"`
	StartedAt  *time.Time      `json:"startedAt"`
	FinishedAt *time.Time      `json:"finishedAt"`
	Result     json.RawMessage `json:"result"`
	Error      *string         `json:"error"`
}
