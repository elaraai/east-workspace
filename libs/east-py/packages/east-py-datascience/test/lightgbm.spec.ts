/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * LightGBM platform function tests
 */
import { East, variant } from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import { LightGBM } from "@elaraai/east-py-datascience";
import * as ex from "./lightgbm.examples.js";
import { PORTABLE_FIXTURE, decodeBase64 } from "./fixtures/portable_interchange.js";

describeEast("LightGBM platform functions", (test) => {

    Assert.examples(test, { lightgbmTrainPredict: ex.lightgbmTrainPredict, lightgbmClassifier: ex.lightgbmClassifier });

    test("train_regressor and predict works", $ => {
        // Simple linear data: y = x1 + x2
        const X = $.let(East.Matrix.fromArray([
            [1.0, 1.0],
            [2.0, 2.0],
            [3.0, 3.0],
            [4.0, 4.0],
            [5.0, 5.0],
        ]));
        const y = $.let(new Float64Array([2.0, 4.0, 6.0, 8.0, 10.0]));

        const config = $.let({
            n_estimators: variant('some', 100n),
            max_depth: variant('some', 4n),
            learning_rate: variant('some', 0.1),
            num_leaves: variant('some', 31n),
            min_child_samples: variant('some', 1n),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('some', 42n),
            n_jobs: variant('none', null),
        });

        // Train model
        const model = $.let(LightGBM.trainRegressor(X, y, config));

        // Predict on training data
        const y_pred = $.let(LightGBM.predict(model, X));

        // Check dimensions
        $(Assert.equal(y_pred.length(), 5n));

        // Check predictions are close to actual values (within 2.5)
        $(Assert.less(y_pred.get(0n).subtract(y.get(0n)).abs(), East.value(2.5)));
        $(Assert.less(y_pred.get(2n).subtract(y.get(2n)).abs(), East.value(2.5)));
        $(Assert.less(y_pred.get(4n).subtract(y.get(4n)).abs(), East.value(2.5)));
    });

    test("train_classifier and predict_class works", $ => {
        // Binary classification data - well-separated clusters (need enough data)
        const X = $.let(East.Matrix.fromArray([
            [0.0, 0.0],
            [0.5, 0.5],
            [1.0, 1.0],
            [1.5, 1.5],
            [2.0, 2.0],
            [10.0, 10.0],
            [10.5, 10.5],
            [11.0, 11.0],
            [11.5, 11.5],
            [12.0, 12.0],
        ]));
        const y = $.let(new BigInt64Array([0n, 0n, 0n, 0n, 0n, 1n, 1n, 1n, 1n, 1n]));

        const config = $.let({
            n_estimators: variant('some', 100n),
            max_depth: variant('some', 4n),
            learning_rate: variant('some', 0.1),
            num_leaves: variant('some', 31n),
            min_child_samples: variant('some', 1n),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('some', 42n),
            n_jobs: variant('none', null),
        });

        // Train model
        const model = $.let(LightGBM.trainClassifier(X, y, config));

        // Predict on training data
        const y_pred = $.let(LightGBM.predictClass(model, X));

        // Check dimensions
        $(Assert.equal(y_pred.length(), 10n));

        // Check predictions are correct (data is well-separated)
        $(Assert.equal(y_pred.get(0n), 0n));  // First cluster should be class 0
        $(Assert.equal(y_pred.get(2n), 0n));
        $(Assert.equal(y_pred.get(5n), 1n));  // Second cluster should be class 1
        $(Assert.equal(y_pred.get(9n), 1n));
    });

    test("predict_proba returns probability matrix", $ => {
        // Binary classification data - well separated (need enough data)
        const X = $.let(East.Matrix.fromArray([
            [0.0, 0.0],
            [0.5, 0.5],
            [1.0, 1.0],
            [1.5, 1.5],
            [2.0, 2.0],
            [10.0, 10.0],
            [10.5, 10.5],
            [11.0, 11.0],
            [11.5, 11.5],
            [12.0, 12.0],
        ]));
        const y = $.let(new BigInt64Array([0n, 0n, 0n, 0n, 0n, 1n, 1n, 1n, 1n, 1n]));

        const config = $.let({
            n_estimators: variant('some', 100n),
            max_depth: variant('some', 4n),
            learning_rate: variant('some', 0.1),
            num_leaves: variant('some', 31n),
            min_child_samples: variant('some', 1n),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('some', 42n),
            n_jobs: variant('none', null),
        });

        // Train model
        const model = $.let(LightGBM.trainClassifier(X, y, config));

        // Get probabilities
        const proba = $.let(LightGBM.predictProba(model, X));

        // Check dimensions: 10 samples x 2 classes
        $(Assert.equal(proba.rows(), 10n));
        $(Assert.equal(proba.getRow(0n).length(), 2n));

        // First sample (class 0) should have high prob for class 0
        $(Assert.greater(proba.get(0n, 0n), East.value(0.6)));
        // Sixth sample (class 1) should have high prob for class 1
        $(Assert.greater(proba.get(5n, 1n), East.value(0.6)));

        // Probabilities should sum to 1 (within tolerance)
        const sum0 = $.let(proba.get(0n, 0n).add(proba.get(0n, 1n)));
        $(Assert.greater(sum0, East.value(0.99)));
        $(Assert.less(sum0, East.value(1.01)));
    });

    test("respects random_state for reproducibility", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0, 2.0],
            [2.0, 3.0],
            [3.0, 4.0],
            [4.0, 5.0],
        ]));
        const y = $.let(new Float64Array([1.0, 2.0, 3.0, 4.0]));

        const config = $.let({
            n_estimators: variant('some', 10n),
            max_depth: variant('some', 2n),
            learning_rate: variant('some', 0.1),
            num_leaves: variant('some', 31n),
            min_child_samples: variant('some', 1n),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('some', 123n),
            n_jobs: variant('none', null),
        });

        // Train two models with same seed
        const model1 = $.let(LightGBM.trainRegressor(X, y, config));
        const model2 = $.let(LightGBM.trainRegressor(X, y, config));

        // Predictions should be identical
        const pred1 = $.let(LightGBM.predict(model1, X));
        const pred2 = $.let(LightGBM.predict(model2, X));

        $(Assert.equal(pred1.get(0n), pred2.get(0n)));
        $(Assert.equal(pred1.get(1n), pred2.get(1n)));
    });

    test("error: train_regressor shape mismatch", $ => {
        const X = $.let(East.Matrix.fromArray([[1.0, 2.0], [3.0, 4.0], [5.0, 6.0]]));  // 3 samples
        const y = $.let(new Float64Array([1.0, 2.0]));  // 2 samples

        const config = $.let({
            n_estimators: variant('none', null),
            max_depth: variant('none', null),
            learning_rate: variant('none', null),
            num_leaves: variant('none', null),
            min_child_samples: variant('none', null),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('none', null),
            n_jobs: variant('none', null),
        });

        $(Assert.throws(LightGBM.trainRegressor(X, y, config), /lightgbm_train_regressor.*X has 3 samples.*y has 2 samples/));
    });

    test("error: train_classifier shape mismatch", $ => {
        const X = $.let(East.Matrix.fromArray([[1.0, 2.0], [3.0, 4.0], [5.0, 6.0]]));  // 3 samples
        const y = $.let(new BigInt64Array([0n, 1n]));  // 2 samples

        const config = $.let({
            n_estimators: variant('none', null),
            max_depth: variant('none', null),
            learning_rate: variant('none', null),
            num_leaves: variant('none', null),
            min_child_samples: variant('none', null),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('none', null),
            n_jobs: variant('none', null),
        });

        $(Assert.throws(LightGBM.trainClassifier(X, y, config), /lightgbm_train_classifier.*X has 3 samples.*y has 2 samples/));
    });

    test("error: predict with wrong model type", $ => {
        const X = $.let(East.Matrix.fromArray([[0.0, 0.0], [1.0, 1.0], [10.0, 10.0], [11.0, 11.0]]));
        const y = $.let(new BigInt64Array([0n, 0n, 1n, 1n]));

        const config = $.let({
            n_estimators: variant('some', 10n),
            max_depth: variant('some', 2n),
            learning_rate: variant('some', 0.1),
            num_leaves: variant('some', 31n),
            min_child_samples: variant('some', 1n),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('some', 42n),
            n_jobs: variant('none', null),
        });

        const classifierModel = $.let(LightGBM.trainClassifier(X, y, config));
        $(Assert.throws(LightGBM.predict(classifierModel, X), /lightgbm_predict.*Expected lightgbm_regressor.*got lightgbm_classifier/));
    });

    test("error: predict_class with wrong model type", $ => {
        const X = $.let(East.Matrix.fromArray([[1.0, 1.0], [2.0, 2.0], [3.0, 3.0], [4.0, 4.0]]));
        const y = $.let(new Float64Array([2.0, 4.0, 6.0, 8.0]));

        const config = $.let({
            n_estimators: variant('some', 10n),
            max_depth: variant('some', 2n),
            learning_rate: variant('some', 0.1),
            num_leaves: variant('some', 31n),
            min_child_samples: variant('some', 1n),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('some', 42n),
            n_jobs: variant('none', null),
        });

        const regressorModel = $.let(LightGBM.trainRegressor(X, y, config));
        $(Assert.throws(LightGBM.predictClass(regressorModel, X), /lightgbm_predict_class.*Expected lightgbm_classifier.*got lightgbm_regressor/));
    });

    test("error: predict_proba with wrong model type", $ => {
        const X = $.let(East.Matrix.fromArray([[1.0, 1.0], [2.0, 2.0], [3.0, 3.0], [4.0, 4.0]]));
        const y = $.let(new Float64Array([2.0, 4.0, 6.0, 8.0]));

        const config = $.let({
            n_estimators: variant('some', 10n),
            max_depth: variant('some', 2n),
            learning_rate: variant('some', 0.1),
            num_leaves: variant('some', 31n),
            min_child_samples: variant('some', 1n),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('some', 42n),
            n_jobs: variant('none', null),
        });

        const regressorModel = $.let(LightGBM.trainRegressor(X, y, config));
        $(Assert.throws(LightGBM.predictProba(regressorModel, X), /lightgbm_predict_proba.*Expected lightgbm_classifier.*got lightgbm_regressor/));
    });

    test("multiclass classifier with non-contiguous class labels works", $ => {
        const X = $.let(East.Matrix.fromArray([
            [0.0, 0.0], [0.2, 0.1], [0.1, 0.3], [0.3, 0.2],
            [5.0, 5.0], [5.2, 5.1], [5.1, 5.3], [5.3, 5.2],
            [10.0, 0.0], [10.2, 0.1], [10.1, 0.3], [10.3, 0.2],
        ]));
        const y = $.let(new BigInt64Array([10n, 10n, 10n, 10n, 20n, 20n, 20n, 20n, 30n, 30n, 30n, 30n]));
        const config = $.let({
            n_estimators: variant('some', 50n),
            max_depth: variant('some', 3n),
            learning_rate: variant('some', 0.1),
            num_leaves: variant('some', 15n),
            min_child_samples: variant('some', 1n),
            subsample: variant('none', null),
            colsample_bytree: variant('none', null),
            reg_alpha: variant('none', null),
            reg_lambda: variant('none', null),
            random_state: variant('some', 42n),
            n_jobs: variant('none', null),
        });

        const model = $.let(LightGBM.trainClassifier(X, y, config));
        const resaved = $.let(LightGBM.resave(model));
        const pred = $.let(LightGBM.predictClass(resaved, X));
        const proba = $.let(LightGBM.predictProba(resaved, X));

        $(Assert.equal(pred.get(0n), 10n));
        $(Assert.equal(pred.get(4n), 20n));
        $(Assert.equal(pred.get(8n), 30n));
        $(Assert.equal(proba.rows(), 12n));
        $(Assert.equal(proba.getRow(0n).length(), 3n));
    });

    test("interchange: LightGBM models east-py-datascience trained predict the same here", $ => {
        const reg = $.const(variant("lightgbm_regressor", {
            data: decodeBase64(PORTABLE_FIXTURE.lightgbm.regressor.data),
            n_features: BigInt(PORTABLE_FIXTURE.lightgbm.regressor.n_features),
        }), LightGBM.Types.ModelBlobType);
        const regPred = $.let(LightGBM.predict(reg, East.Matrix.fromArray(PORTABLE_FIXTURE.lightgbm.regressor.X)));
        PORTABLE_FIXTURE.lightgbm.regressor.predictions.forEach((expected, i) => {
            $(Assert.less(regPred.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(1e-6)));
        });

        const clf = $.const(variant("lightgbm_classifier", {
            data: decodeBase64(PORTABLE_FIXTURE.lightgbm.classifier.data),
            n_features: BigInt(PORTABLE_FIXTURE.lightgbm.classifier.n_features),
            n_classes: BigInt(PORTABLE_FIXTURE.lightgbm.classifier.n_classes),
        }), LightGBM.Types.ModelBlobType);
        const Xc = $.let(East.Matrix.fromArray(PORTABLE_FIXTURE.lightgbm.classifier.X));
        const classes = $.let(LightGBM.predictClass(clf, Xc));
        const proba = $.let(LightGBM.predictProba(clf, Xc));
        PORTABLE_FIXTURE.lightgbm.classifier.classes.forEach((expected, i) => {
            $(Assert.equal(classes.get(BigInt(i)), BigInt(expected)));
        });
        PORTABLE_FIXTURE.lightgbm.classifier.probabilities.forEach((row, r) => {
            row.forEach((expected, c) => {
                $(Assert.less(proba.get(BigInt(r), BigInt(c)).subtract(East.value(expected)).abs(), East.value(1e-6)));
            });
        });
    });

    test("error: legacy cloudpickle blob is refused naming lightgbm_resave", $ => {
        const legacy = $.let(variant('lightgbm_regressor', {
            data: new Uint8Array([0x80, 0x04, 0x95, 0x01, 0x00]),
            n_features: 2n,
        }), LightGBM.Types.ModelBlobType);
        const X = $.let(East.Matrix.fromArray([[1.0, 2.0]]));
        $(Assert.throws(LightGBM.predict(legacy, X), /lightgbm_predict.*lightgbm_resave/));
    });

    test("hardened: regressor with subsample, colsample_bytree, reg_alpha, reg_lambda fits nonlinear curve", $ => {
        const rows: number[][] = [];
        const ys: number[] = [];
        for (let i = 0; i < 32; i++) {
            const x0 = i * 0.25;
            const x1 = (i % 4) * 1.0;
            rows.push([x0, x1]);
            ys.push(2.0 * x0 + 3.0 * x1);
        }
        const X = $.let(East.Matrix.fromArray(rows));
        const y = $.let(new Float64Array(ys));
        const m = $.let(LightGBM.trainRegressor(X, y, {
            n_estimators: variant("some", 60n),
            num_leaves: variant("some", 8n),
            max_depth: variant("some", 4n),
            learning_rate: variant("some", 0.15),
            min_child_samples: variant("some", 2n),
            subsample: variant("some", 0.8),
            colsample_bytree: variant("some", 0.9),
            reg_alpha: variant("some", 0.1),
            reg_lambda: variant("some", 0.5),
            random_state: variant("some", 42n),
            n_jobs: variant("some", 1n),
        }));
        const pred = $.let(LightGBM.predict(m, East.Matrix.fromArray([[1.0, 1.0], [6.0, 2.0]])));
        $(Assert.less(pred.get(0n).subtract(East.value(5.0)).abs(), East.value(2.5)));
        $(Assert.less(pred.get(1n).subtract(East.value(18.0)).abs(), East.value(3.0)));
    });
}, { exportOnly: true });
