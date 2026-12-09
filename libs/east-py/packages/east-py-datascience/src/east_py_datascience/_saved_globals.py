#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The module attributes a model blob of this package may name.

:func:`east_py_datascience._common.deserialize` rebuilds a blob only from
these exact ``(module, name)`` pairs. The set is what this package's train
functions save, found by ``tests/test_saved_globals.py``, which trains every
model and walks its blob: a pair a blob names that is missing here fails that
spec, which prints the lines to add. Where two supported releases of a
library name one object differently, both pairs are listed.

A blob in a repository was saved with the library versions the release that
saved it pinned, which differ by release and by Python version. The pairs
only some of those versions save are in :data:`SAVED_BY_SOME_VERSIONS`, each
with the versions that save it.

Nothing here builds code or reaches the interpreter, the file system, a
process or the network.
"""

#: The pairs only some of the library versions a release of
#: east-py-datascience pinned save -> (the distribution, the pinned versions
#: that save it). Each is in :data:`SAVED_GLOBALS`; under another version of
#: its library it may name nothing.
SAVED_BY_SOME_VERSIONS: dict[tuple[str, str], tuple[str, tuple[str, ...]]] = {
    # scipy 1.17.1 (releases 1.0.1 to 1.0.4, and 1.0.5 to 1.0.109 on Python 3.13
    # and 3.14): a spline interpolator's array namespace function
    ("scipy._lib.array_api_compat.numpy._aliases", "asarray"): ("scipy", ("1.17.1",)),
    # scipy 1.18.1 (releases since 1.0.110 on Python 3.13 and 3.14): the spline a
    # BSpline holds
    ("scipy.interpolate._bsplines", "_BSpline"): ("scipy", ("1.18.1",)),
}

SAVED_GLOBALS: frozenset[tuple[str, str]] = frozenset(SAVED_BY_SOME_VERSIONS) | frozenset({
    # collections: the ordered and default dicts a model's state is kept in
    ("collections", "OrderedDict"),
    ("collections", "defaultdict"),
    # east_py_datascience: this package's own saved objects
    ("east_py_datascience.scipy.scipy_impl", "FixedBandwidth"),
    ("east_py_datascience.shap.shap_impl", "KernelMargin"),
    ("east_py_datascience.shap.shap_impl", "KernelModelOutput"),
    ("east_py_datascience.shap.shap_impl", "shap_link"),
    # lightgbm: boosters and their sklearn estimators
    ("lightgbm.basic", "Booster"),
    ("lightgbm.sklearn", "LGBMClassifier"),
    ("lightgbm.sklearn", "LGBMRegressor"),
    # mapie: conformal wrappers, their estimators and conformity scores
    ("mapie.classification", "SplitConformalClassifier"),
    ("mapie.classification", "_MapieClassifier"),
    ("mapie.conformity_scores.bounds.absolute", "AbsoluteConformityScore"),
    ("mapie.conformity_scores.sets.aps", "APSConformityScore"),
    ("mapie.conformity_scores.sets.lac", "LACConformityScore"),
    ("mapie.estimator.classifier", "EnsembleClassifier"),
    ("mapie.estimator.regressor", "EnsembleRegressor"),
    ("mapie.regression.quantile_regression", "ConformalizedQuantileRegressor"),
    ("mapie.regression.quantile_regression", "_MapieQuantileRegressor"),
    ("mapie.regression.regression", "CrossConformalRegressor"),
    ("mapie.regression.regression", "SplitConformalRegressor"),
    ("mapie.regression.regression", "_MapieRegressor"),
    # ngboost: the regressor, its distributions and scoring rule
    ("ngboost.api", "NGBRegressor"),
    ("ngboost.distns.lognormal", "LogNormal"),
    ("ngboost.distns.normal", "Normal"),
    ("ngboost.ngboost", "NGBoost.predict"),
    ("ngboost.scores", "LogScore"),
    # numpy: arrays, scalars, dtypes and random generators (numpy 2 moved numpy.core to numpy._core)
    ("numpy", "dtype"),
    ("numpy", "float32"),
    ("numpy", "float64"),
    ("numpy", "vectorize"),
    ("numpy._core.multiarray", "scalar"),
    ("numpy._core.numeric", "_frombuffer"),
    ("numpy.core.multiarray", "scalar"),
    ("numpy.core.numeric", "_frombuffer"),
    ("numpy.random._mt19937", "MT19937"),
    ("numpy.random._pcg64", "PCG64"),
    ("numpy.random._pickle", "__bit_generator_ctor"),
    ("numpy.random._pickle", "__generator_ctor"),
    ("numpy.random._pickle", "__randomstate_ctor"),
    ("numpy.random.bit_generator", "SeedSequence"),
    ("numpy.random.bit_generator", "__pyx_unpickle_SeedSequence"),
    # pandas: the indexes of a PyMC trace's coordinates
    ("pandas", "Index"),
    ("pandas.core.indexes.base", "_new_Index"),
    # scipy: interpolators and kernel density estimates
    ("scipy.interpolate._bsplines", "BSpline"),
    ("scipy.interpolate._interpolate", "interp1d"),
    ("scipy.interpolate._interpolate", "interp1d._call_linear"),
    ("scipy.interpolate._interpolate", "interp1d._call_spline"),
    ("scipy.stats._kde", "gaussian_kde"),
    ("scipy.stats._kde", "gaussian_kde.scotts_factor"),
    ("scipy.stats._kde", "gaussian_kde.silverman_factor"),
    # shap: explainers, their masker, data, model and link wrappers
    ("shap.explainers._kernel", "KernelExplainer"),
    ("shap.explainers._tree", "SingleTree"),
    ("shap.explainers._tree", "TreeEnsemble"),
    ("shap.explainers._tree", "TreeExplainer"),
    ("shap.maskers._tabular", "Independent"),
    ("shap.utils._legacy", "DenseData"),
    ("shap.utils._legacy", "IdentityLink"),
    ("shap.utils._legacy", "IdentityLink.f"),
    ("shap.utils._legacy", "Model"),
    # sklearn: estimators, kernels, encoders and losses (sklearn 1.5 names its _loss module
    # _loss, sklearn 1.4 sklearn._loss._loss)
    ("_loss", "CyPinballLoss"),
    ("_loss", "__pyx_unpickle_CyPinballLoss"),
    ("sklearn._loss._loss", "CyPinballLoss"),
    ("sklearn._loss._loss", "__pyx_unpickle_CyPinballLoss"),
    ("sklearn._loss.link", "IdentityLink"),
    ("sklearn._loss.link", "Interval"),
    ("sklearn._loss.loss", "PinballLoss"),
    ("sklearn.ensemble._hist_gradient_boosting.binning", "_BinMapper"),
    ("sklearn.ensemble._hist_gradient_boosting.gradient_boosting", "HistGradientBoostingRegressor"),
    ("sklearn.ensemble._hist_gradient_boosting.predictor", "TreePredictor"),
    ("sklearn.gaussian_process._gpr", "GaussianProcessRegressor"),
    ("sklearn.gaussian_process._gpr", "GaussianProcessRegressor.predict"),
    ("sklearn.gaussian_process.kernels", "ConstantKernel"),
    ("sklearn.gaussian_process.kernels", "DotProduct"),
    ("sklearn.gaussian_process.kernels", "Matern"),
    ("sklearn.gaussian_process.kernels", "Product"),
    ("sklearn.gaussian_process.kernels", "RBF"),
    ("sklearn.gaussian_process.kernels", "RationalQuadratic"),
    ("sklearn.mixture._base", "BaseMixture.predict"),
    ("sklearn.mixture._gaussian_mixture", "GaussianMixture"),
    ("sklearn.model_selection._split", "KFold"),
    ("sklearn.multioutput", "RegressorChain"),
    ("sklearn.preprocessing._encoders", "OrdinalEncoder"),
    ("sklearn.preprocessing._label", "LabelEncoder"),
    ("sklearn.tree._classes", "DecisionTreeRegressor"),
    ("sklearn.tree._tree", "Tree"),
    # torch: modules, parameters and tensors (storages load as weights only, in _common)
    ("torch._utils", "_rebuild_parameter"),
    ("torch._utils", "_rebuild_tensor_v2"),
    ("torch.nn.modules.activation", "LeakyReLU"),
    ("torch.nn.modules.activation", "ReLU"),
    ("torch.nn.modules.activation", "Sigmoid"),
    ("torch.nn.modules.activation", "Softmax"),
    ("torch.nn.modules.activation", "Tanh"),
    ("torch.nn.modules.container", "Sequential"),
    ("torch.nn.modules.dropout", "Dropout"),
    ("torch.nn.modules.linear", "Linear"),
    # xarray: the data tree, variables and indexes of a PyMC trace
    ("xarray.core.datatree", "DataTree"),
    ("xarray.core.indexes", "PandasIndex"),
    ("xarray.core.indexing", "PandasIndexingAdapter"),
    ("xarray.core.variable", "IndexVariable"),
    ("xarray.core.variable", "Variable"),
    # xgboost: boosters and their sklearn estimators
    ("xgboost.core", "Booster"),
    ("xgboost.sklearn", "XGBClassifier"),
    ("xgboost.sklearn", "XGBModel.predict"),
    ("xgboost.sklearn", "XGBRegressor"),
})

__all__ = ["SAVED_BY_SOME_VERSIONS", "SAVED_GLOBALS"]
