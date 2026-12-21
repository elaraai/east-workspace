# Pull request checks

**Applies to:** every pull request into `main`, and every workflow under
`.github/workflows` a pull request starts.

No check is optional, and none runs for a change it is not about. A pull
request merges when one status on its head commit is green: **`all checks`**.

---

## 1. What `all checks` holds

Each workflow says for itself which changes it is about, in the `paths` of its
`pull_request` trigger, and GitHub starts it for those: a change to `libs/east-c`
starts east-c's build, gates and lint, and the workflows of what is built on
it; a change to a page of docs starts neither. A check that starts for some
pull requests cannot be required by name, since GitHub would wait for ever on
the pull requests it never starts for. So main requires one status, set by
`.github/workflows/pull-request-checks.yml` from two lists:

- **the workflows the pull request's changed files start**, read from every
  workflow's own trigger as the base branch has it;
- **the workflow runs on its head commit.**

| The status | When |
|---|---|
| `failure` | A workflow's newest run on the head commit failed, was cancelled, timed out or never started up. It says which |
| `pending` | A run is queued or under way; or a workflow the changes start has no run. It says which |
| `success` | Every workflow the changes start has run, and no run on the head commit failed |

It is set when the pull request is opened, pushed to or edited, and again each
time one of its workflows finishes, a run again included: running a failed job
again turns the status green when it passes, with nothing else to do.

**Not started.** A workflow the changes start can have no run for four
reasons, and a push to the branch starts it in each once the branch merges
cleanly into its base:

- the pull request conflicts with its base: GitHub starts no workflow for it;
- its base was changed, to `main` say, after its last push: a workflow
  narrowed to that branch (`Release`) is not started by the change of base;
- the workflow reached the base branch after the pull request's last push;
- the pull request changes more than 300 files: GitHub reads only the first
  300 when it decides what a path filter starts.

**What it runs.** The workflow runs the base branch's copy of the check and
none of the pull request's code; its files and its runs come from the API. A
pull request cannot change what it is held to. A workflow the pull request
itself changes is read by GitHub as the pull request has it, so the base's
copy expects no run of it; a run it has is judged like any other.

---

## 2. Adding a check

A check is a job of a workflow. To hold pull requests to a new one:

1. **Put it in the workflow of what it checks**, or in a new workflow with a
   `pull_request` trigger. Narrow the trigger's `paths` to everything that can
   change the check's answer — the sources, what they are built on, the
   check's own script and configuration, the workflow's own file — and to
   nothing else.
2. **A new workflow is named in `pull-request-checks.yml`**, under
   `workflow_run`: that is how the status hears it has finished.

Nothing else: the status holds it from the next pull request. Do not add it to
main's required checks. `all checks` is the one required there, beside the two
that judge a pull request's description and labels and so set themselves
(`gate`, `editing proof`); it holds those two as well.

A trigger is written in the forms the workflows here use: `paths` and
`branches` as lists, under `pull_request:` on a line of its own. The check's
reader refuses `paths-ignore`, a `!` pattern, braces and brackets, and the
tests fail on a workflow it cannot read.

---

## 3. What enforces this

`scripts/lib/pull-request-checks.mjs` is the check: the reader of a workflow's
trigger, GitHub's path patterns, the workflows a set of changed files starts,
and the verdict over a commit's runs. `scripts/test/pull-request-checks.test.mjs`
holds each, and holds this repository's workflows to it — `make check-version`
runs it on every pull request:

- every workflow's trigger is one the reader takes;
- every workflow has a name of its own;
- a workflow narrowed to paths lists its own file among them;
- `pull-request-checks.yml` names every workflow a pull request starts, and
  no other.

To see what the status would say of a pull request now, with nothing set:

```bash
node scripts/pull-request-checks.mjs 2033
```

**What nothing holds yet.** That a workflow's `paths` name *everything* its
checks read is on whoever writes them: a lint that reads a configuration file
its workflow does not list is not started by a change to that file.
