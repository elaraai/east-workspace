#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The module attributes a model blob of this package may name.

:func:`east_py_datascience._common.deserialize` rebuilds a blob only from
these exact ``(module, name)`` pairs. A pickle is read in three places, and
the set is exactly what they read: the EconML estimators
``causal_dml_train`` saves (every nuisance model, discrete or continuous
treatment, with and without confounders), and the pickles releases 1.0.1 to
1.0.128 wrote for XGBoost (regressor, classifier, a regressor per quantile;
with and without categorical columns) and LightGBM (regressor, classifier),
which ``xgboost_resave`` and ``lightgbm_resave`` convert to the portable
forms. ``tests/test_saved_globals.py`` builds every one of those blobs and
walks it: a pair a blob names that is missing here fails that spec, which
prints the lines to add, and so does a pair here that no blob names.

A blob in a repository was saved with the library versions the release that
saved it pinned, which differ by release and by Python version. A pair only
some of those versions save goes in :data:`SAVED_BY_SOME_VERSIONS`, with the
versions that save it. None does now: XGBoost 3.2.0 (releases 1.0.1 to
1.0.109) and 3.4.1 (since 1.0.110), and numpy 2.3.5 (Intel macOS) and 2.4.4,
save the same pairs; every release pinned scikit-learn 1.5.2, whose loss
module is ``_loss`` on every Python; and no remaining blob holds a SciPy object.

Nothing here builds code or reaches the interpreter, the file system, a
process or the network.
"""

#: The pairs only some of the library versions a release of
#: east-py-datascience pinned save -> (the distribution, the pinned versions
#: that save it). Each is in :data:`SAVED_GLOBALS`; under another version of
#: its library it may name nothing.
SAVED_BY_SOME_VERSIONS: dict[tuple[str, str], tuple[str, tuple[str, ...]]] = {}

SAVED_GLOBALS: frozenset[tuple[str, str]] = frozenset(SAVED_BY_SOME_VERSIONS) | frozenset({
    # collections: the ordered and default dicts a LightGBM estimator's state is kept in
    ("collections", "OrderedDict"),
    ("collections", "defaultdict"),
    # econml: the LinearDML estimator, its nuisance and final stages and inference
    ("econml.dml._rlearner", "_ModelFinal"),
    ("econml.dml._rlearner", "_ModelNuisance"),
    ("econml.dml.dml", "LinearDML"),
    ("econml.dml.dml", "_FinalWrapper"),
    ("econml.dml.dml", "_FirstStageSelector"),
    ("econml.inference._inference", "StatsModelsInference"),
    ("econml.sklearn_extensions.linear_model", "StatsModelsLinearRegression"),
    ("econml.sklearn_extensions.model_selection", "FixedModelSelector"),
    ("econml.utilities", "add_intercept"),
    ("econml.validate.sensitivity_analysis", "SensitivityParams"),
    # lightgbm: boosters and their sklearn estimators
    ("lightgbm.basic", "Booster"),
    ("lightgbm.sklearn", "LGBMClassifier"),
    ("lightgbm.sklearn", "LGBMRegressor"),
    # numpy: arrays, scalars, dtypes and random states
    ("numpy", "dtype"),
    ("numpy", "float64"),
    ("numpy", "ndarray"),
    ("numpy._core.multiarray", "_reconstruct"),
    ("numpy._core.multiarray", "scalar"),
    ("numpy._core.numeric", "_frombuffer"),
    ("numpy.random._mt19937", "MT19937"),
    ("numpy.random._pickle", "__bit_generator_ctor"),
    ("numpy.random._pickle", "__randomstate_ctor"),
    # sklearn: nuisance models, their trees and losses, encoders (sklearn 1.5 names
    # its compiled loss module _loss)
    ("_loss", "CyHalfBinomialLoss"),
    ("_loss", "CyHalfSquaredError"),
    ("_loss", "__pyx_unpickle_CyHalfBinomialLoss"),
    ("_loss", "__pyx_unpickle_CyHalfSquaredError"),
    ("sklearn._loss.link", "IdentityLink"),
    ("sklearn._loss.link", "Interval"),
    ("sklearn._loss.link", "LogitLink"),
    ("sklearn._loss.loss", "HalfBinomialLoss"),
    ("sklearn._loss.loss", "HalfSquaredError"),
    ("sklearn.dummy", "DummyClassifier"),
    ("sklearn.dummy", "DummyRegressor"),
    ("sklearn.ensemble._forest", "RandomForestClassifier"),
    ("sklearn.ensemble._forest", "RandomForestRegressor"),
    ("sklearn.ensemble._gb", "GradientBoostingClassifier"),
    ("sklearn.ensemble._gb", "GradientBoostingRegressor"),
    ("sklearn.linear_model._base", "LinearRegression"),
    ("sklearn.linear_model._logistic", "LogisticRegression"),
    ("sklearn.preprocessing._encoders", "OneHotEncoder"),
    ("sklearn.preprocessing._function_transformer", "FunctionTransformer"),
    ("sklearn.preprocessing._label", "LabelEncoder"),
    ("sklearn.tree._classes", "DecisionTreeClassifier"),
    ("sklearn.tree._classes", "DecisionTreeRegressor"),
    ("sklearn.tree._tree", "Tree"),
    # xgboost: boosters and their sklearn estimators
    ("xgboost.core", "Booster"),
    ("xgboost.sklearn", "XGBClassifier"),
    ("xgboost.sklearn", "XGBRegressor"),
})

__all__ = ["SAVED_BY_SOME_VERSIONS", "SAVED_GLOBALS"]
