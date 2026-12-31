import Evaluation from "./PTN/Evaluation";
import Linenum from "./PTN/Linenum";
import Result from "./PTN/Result";
import Move from "./PTN/Move";
import Nop from "./PTN/Nop";
import Ply, { pliesEqual } from "./PTN/Ply";
import Tag from "./PTN/Tag";

import { escapeRegExp, isArray, isFunction, uniqBy } from "lodash";

// Default branch name pattern: {moveNumber}{player}{index} e.g., "3w1", "14b2"
// Also handles nested branches like "3w1/4w1"
const DEFAULT_BRANCH_PATTERN = /^(\d+[wb]\d+)(\/\d+[wb]\d+)*$/;

export default class GameMutations {
  // The first plies of the main line belong to a server: an online game's
  // (config.syncedMainline) or a followed PlayTak game's
  // (config.playtakSyncedMainline)
  hasProtectedMainline() {
    return Boolean(
      this.config &&
        (this.config.isOnline ||
          (this.config.playtakLive && this.config.playtakID))
    );
  }

  // How many main-line plies the server owns, or null if unknown
  get syncedMainlineCount() {
    const configured = parseInt(
      this.config.isOnline
        ? this.config.syncedMainline
        : this.config.playtakSyncedMainline,
      10
    );
    return Number.isFinite(configured) ? Math.max(0, configured) : null;
  }

  getMainlinePlyKey(ply) {
    const min = ply && ply.min ? ply.min : {};
    return [
      min.specialPiece || "",
      min.pieceCount || "",
      min.column || "",
      min.row || "",
      min.direction || "",
      min.distribution || "",
    ].join("|");
  }

  getProtectedMainlinePlies() {
    if (!this.hasProtectedMainline()) {
      return [];
    }

    // An online game with no count yet has synced nothing; a PlayTak game
    // with no count protects its whole main line
    const configured = this.syncedMainlineCount;
    const protectedCount =
      configured !== null
        ? configured
        : this.config.isOnline
        ? 0
        : Number.MAX_SAFE_INTEGER;
    if (!protectedCount) {
      return [];
    }

    const protectedPlies = [];
    for (let i = 0; i < this.plies.length; i += 1) {
      const ply = this.plies[i];
      if (!ply || ply.branch || ply.text === "--") {
        continue;
      }
      protectedPlies.push(ply);
      if (protectedPlies.length >= protectedCount) {
        break;
      }
    }

    return protectedPlies;
  }

  getProtectedMainlinePlyIDs() {
    return this.getProtectedMainlinePlies().map((ply) => ply.id);
  }

  isProtectedMainlinePly(plyID) {
    const parsedPlyID = parseInt(plyID, 10);
    if (!Number.isFinite(parsedPlyID)) {
      return false;
    }
    return this.getProtectedMainlinePlyIDs().includes(parsedPlyID);
  }

  preservesProtectedMainline(candidatePTN) {
    const protectedMainline = this.getProtectedMainlinePlies();
    if (!protectedMainline.length) {
      return true;
    }

    const protectedKeys = protectedMainline.map((ply) =>
      this.getMainlinePlyKey(ply)
    );
    const signature = protectedKeys.join("\n");
    const cache = this._protectedMainlinePreservationCache;
    if (
      cache &&
      cache.signature === signature &&
      cache.candidatePTN === candidatePTN
    ) {
      return cache.result;
    }

    let parsedGame;
    try {
      parsedGame = new this.constructor({ ptn: candidatePTN });
    } catch (error) {
      return true;
    }

    let matched = 0;
    let result = true;
    for (let i = 0; i < parsedGame.plies.length; i += 1) {
      const ply = parsedGame.plies[i];
      if (!ply || ply.branch || ply.text === "--") {
        continue;
      }
      if (matched >= protectedKeys.length) {
        break;
      }
      if (!pliesEqual(ply, protectedMainline[matched])) {
        result = false;
        break;
      }
      matched += 1;
    }

    if (matched < protectedKeys.length) {
      result = false;
    }

    this._protectedMainlinePreservationCache = {
      signature,
      candidatePTN,
      result,
    };
    return result;
  }

  // Check if a branch name is a default auto-generated name
  _isDefaultBranchName(branchName) {
    if (!branchName) return true; // Main branch (empty string) is "default"
    return DEFAULT_BRANCH_PATTERN.test(branchName);
  }

  // Get the leaf segment of a branch name (last part after /)
  _getBranchLeaf(branchName) {
    if (!branchName) return "";
    const parts = branchName.split("/");
    return parts[parts.length - 1];
  }

  // Get the parent path of a branch name (everything before last /)
  _getBranchParent(branchName) {
    if (!branchName) return "";
    const lastSlash = branchName.lastIndexOf("/");
    return lastSlash >= 0 ? branchName.substring(0, lastSlash) : "";
  }

  // Generate a default branch name for a ply
  _generateDefaultBranchName(ply, index) {
    const moveNum = ply.move.number;
    const player = ply.player === 1 ? "w" : "b";
    return `${moveNum}${player}${index}`;
  }

  // Generate a default branch name for a ply at `index` among its siblings.
  // If another line already has that name, use the lowest free index instead.
  // The chosen name is added to `taken`.
  _generateFreeBranchName(ply, parentPath, index, taken) {
    const nameAt = (i) => {
      const leaf = this._generateDefaultBranchName(ply, i);
      return parentPath ? `${parentPath}/${leaf}` : leaf;
    };
    let name = nameAt(index);
    for (let i = 1; taken.has(name); i++) {
      name = nameAt(i);
    }
    taken.add(name);
    return name;
  }

  // Branch names in use, except those about to be renamed
  _getTakenBranchNames(...vacated) {
    const taken = new Set(Object.keys(this.branches));
    vacated.forEach((name) => taken.delete(name));
    return taken;
  }

  // Replaces the PTN, keeping the stored annotations as they are (unlike an
  // edit of the PTN, which takes in changes to its annotation notes)
  replacePTN(ptn, state = this.minState) {
    this.recordChange(() => {
      this.init({ ...this.params, ptn, state });
    });
  }

  // Turns or flips the game, and its annotations with it
  transform(transform) {
    const ptn = this.toString({ transform });
    const annotations = this._transformAnnotations(transform);
    this.recordChange(
      () => {
        this.init({ ...this.params, ptn, state: this.minState, annotations });
      },
      { annotations: { transform } }
    );
    return ptn;
  }

  promoteBranch(branch) {
    let ply = this.branches[branch];
    if (!ply) {
      // Unknown branch: nothing to promote
      return;
    }
    // Sort siblings by ID before determining index
    if (ply.branches.length) {
      ply.branches.sort((a, b) => a.id - b.id);
    }
    const index = ply.branches.findIndex((p) => ply.id === p.id);
    if (index < 1) {
      // The main line, or already first at its branch point
      return;
    } else if (index === 1) {
      return this.makeBranchMain(branch);
    } else {
      this.recordChange(() => {
        // Save position using serializable path (survives init)
        const currentPly = this.board.ply;
        const plyIsDone = this.board.plyIsDone;
        const path = currentPly ? currentPly.getSerializablePath() : null;

        // Get the sibling we're swapping with
        const siblingPly = ply.branches[index - 1];
        const siblingBranch = siblingPly.branch;

        // Determine if branches have default names
        const promotedIsDefault = this._isDefaultBranchName(
          this._getBranchLeaf(branch)
        );
        const siblingIsDefault = this._isDefaultBranchName(
          this._getBranchLeaf(siblingBranch)
        );

        // Calculate new branch names based on whether they're default or custom
        let newPromotedBranch = branch;
        let newSiblingBranch = siblingBranch;

        // After promotion:
        // - Promoted branch moves from position `index` to `index - 1` in branches array
        // - Sibling moves from position `index - 1` to `index` in branches array
        // Branch name suffix = array position (1-indexed, since branches[0] is main)
        // So promoted gets suffix `index - 1`, sibling gets suffix `index`
        if (promotedIsDefault && siblingIsDefault) {
          // Both default: swap names (they just exchange positions)
          newPromotedBranch = siblingBranch;
          newSiblingBranch = branch;
        } else if (promotedIsDefault && !siblingIsDefault) {
          // Promoted is default, sibling is custom: generate new default name
          // Promoted moves to position index-1, so suffix is index-1
          newPromotedBranch = this._generateFreeBranchName(
            ply,
            this._getBranchParent(branch),
            index - 1,
            this._getTakenBranchNames(branch)
          );
        } else if (!promotedIsDefault && siblingIsDefault) {
          // Promoted is custom, sibling is default: generate new default name
          // Sibling moves to position index, so suffix is index
          newSiblingBranch = this._generateFreeBranchName(
            siblingPly,
            this._getBranchParent(siblingBranch),
            index,
            this._getTakenBranchNames(siblingBranch)
          );
        }
        // If both are custom, both keep their names

        const oldID = ply.id;
        const newID = ply.branches[index - 1].id;
        let length = 0;
        let tempPly = ply;
        while (tempPly && tempPly.branch === branch) {
          length += 1;
          tempPly = this.plies[tempPly.id + 1];
        }
        let plies = [...this.plies];
        let branchPlies = plies.splice(oldID, length);
        plies.splice(newID, 0, ...branchPlies);
        this._renumberPlies(plies);

        // Apply branch renames if needed (use temp name to avoid conflicts)
        if (
          newPromotedBranch !== branch ||
          newSiblingBranch !== siblingBranch
        ) {
          const tempBranch = `__temp_${Date.now()}__`;
          const currentTargetBranch = this.board.targetBranch;

          // First pass: rename promoted branch to temp
          if (newPromotedBranch !== branch) {
            plies.forEach((p) => {
              if (p.branch === branch) {
                p.branch = tempBranch;
                p.linenum.branch = tempBranch;
              } else if (p.branch.startsWith(branch + "/")) {
                p.branch = tempBranch + p.branch.substring(branch.length);
                p.linenum.branch = p.branch;
              }
            });
          }

          // Second pass: rename sibling branch to its new name
          if (newSiblingBranch !== siblingBranch) {
            plies.forEach((p) => {
              if (p.branch === siblingBranch) {
                p.branch = newSiblingBranch;
                p.linenum.branch = newSiblingBranch;
              } else if (p.branch.startsWith(siblingBranch + "/")) {
                p.branch =
                  newSiblingBranch + p.branch.substring(siblingBranch.length);
                p.linenum.branch = p.branch;
              }
            });
          }

          // Third pass: rename temp to final promoted name
          if (newPromotedBranch !== branch) {
            plies.forEach((p) => {
              if (p.branch === tempBranch) {
                p.branch = newPromotedBranch;
                p.linenum.branch = newPromotedBranch;
              } else if (p.branch.startsWith(tempBranch + "/")) {
                p.branch =
                  newPromotedBranch + p.branch.substring(tempBranch.length);
                p.linenum.branch = p.branch;
              }
            });
          }

          // Update targetBranch if it was affected by the rename
          if (currentTargetBranch === branch) {
            this.board.targetBranch = newPromotedBranch;
          } else if (currentTargetBranch.startsWith(branch + "/")) {
            this.board.targetBranch =
              newPromotedBranch + currentTargetBranch.substring(branch.length);
          } else if (currentTargetBranch === siblingBranch) {
            this.board.targetBranch = newSiblingBranch;
          } else if (currentTargetBranch.startsWith(siblingBranch + "/")) {
            this.board.targetBranch =
              newSiblingBranch +
              currentTargetBranch.substring(siblingBranch.length);
          }
        }

        // Sort ALL siblings arrays after ID changes
        plies.forEach((ply) => {
          if (ply.branches.length) {
            ply.branches.sort((a, b) => a.id - b.id);
          }
        });

        // Rebuild branches object and branches.parent references
        let branches = {};
        plies.forEach((ply) => {
          if (!(ply.branch in branches)) {
            branches[ply.branch] = ply;
          }
          if (ply.branches.length) {
            ply.branches.parent = branches[ply.branch];
          }
        });
        this.branches = branches;
        this.plies = plies;

        // Let init() rebuild the tree structure (children arrays)
        this._updatePTN();
        this.init({ ...this.params, ptn: this.ptn });

        // Restore position using the path
        if (path) {
          const targetPly = this.findPlyFromPath(path);
          if (targetPly) {
            this.board.goToPly(targetPly.id, plyIsDone);
          }
        }
      });
    }
  }

  // Give `plies` (the new order) ids matching their positions, carrying the
  // comments stored by ply id with them. Comments before the first move
  // (id -1) don't belong to a ply and stay put.
  _renumberPlies(plies) {
    const remap = (comments) => {
      const result = comments[-1] ? { [-1]: comments[-1] } : {};
      plies.forEach((ply, id) => {
        if (comments[ply.id]) {
          result[id] = comments[ply.id];
        }
      });
      return result;
    };
    this.notes = remap(this.notes);
    this.chatlog = remap(this.chatlog);
    this.annotationsByPly = Object.freeze(remap(this.annotationsByPly));
    plies.forEach((ply, id) => {
      ply.id = id;
    });
  }

  _makeBranchMain(branch, recursively) {
    let ply = this.branches[branch];
    if (!ply) {
      throw new Error("Invalid branch");
    }

    // Ensure branches array is sorted before we start
    if (ply.branches.length) {
      ply.branches.sort((a, b) => a.id - b.id);
    }

    // Collect startPly's line from startPly onward, plus every branch that
    // forks off it after startPly, and their subtrees. Chosen by position in
    // the tree, not by name, so startPly's own siblings (other branches at the
    // same branch point) and forks before startPly are left out even when
    // their names start with this line's name.
    const getDescendents = (startPly) => {
      const descendents = [];
      const visit = (rootPly) => {
        // A line's plies may not be contiguous
        this.plies.forEach((ply) => {
          if (
            !ply ||
            ply.branch !== rootPly.branch ||
            ply.index < rootPly.index
          ) {
            return;
          }
          descendents.push(ply);
          // Branches forking off this line at this ply
          if (ply !== rootPly && ply.branches[0] === ply) {
            ply.branches.slice(1).forEach(visit);
          }
        });
      };
      visit(startPly);
      return uniqBy(descendents, "id");
    };

    const promotedIndex = ply.branches.findIndex((p) => ply.id === p.id);
    const oldID = ply.id;
    const newID = ply.branches[0].id;
    const mainBranch = ply.branches[0].branch;

    // Collect intermediate siblings (between main and promoted) for renaming
    const intermediateSiblings = [];
    for (let si = 1; si < promotedIndex; si++) {
      intermediateSiblings.push({
        ply: ply.branches[si],
        oldBranch: ply.branches[si].branch,
        oldIndex: si,
        newIndex: si + 1,
      });
    }

    // Collect branches to be swapped and their descendents
    let newMain = getDescendents(ply);
    let oldMain = getDescendents(this.plies[newID]);

    // Rename new main branches
    const oldBranchRegExp = new RegExp(
      "^" + (branch ? escapeRegExp(branch) + "(\\/|$)" : "")
    );
    const newBranchFull = branch && mainBranch ? mainBranch + "$1" : mainBranch;
    newMain.forEach((ply) => {
      ply.branch = ply.branch.replace(oldBranchRegExp, newBranchFull);
      ply.linenum.branch = ply.branch;
      if (this.board.plyID === ply.id) {
        this.board.targetBranch = ply.branch;
      }
    });

    // Rename intermediate siblings to temp names FIRST to avoid conflicts
    // with old main rename (old main may get a name that matches an intermediate sibling)
    const parentPath = this._getBranchParent(branch);
    const currentTargetBranch = this.board.targetBranch;
    // Custom names stay as-is
    const defaultSiblings = intermediateSiblings.filter((sib) =>
      this._isDefaultBranchName(this._getBranchLeaf(sib.oldBranch))
    );
    // Names in use once the promoted line and renamed siblings give up theirs
    const taken = this._getTakenBranchNames(
      branch,
      ...defaultSiblings.map((sib) => sib.oldBranch)
    );

    // Old main goes to index 1
    const oldMainNewBranch = this._generateFreeBranchName(
      this.plies[newID],
      parentPath,
      1,
      taken
    );

    const tempRenames = [];
    for (const sib of defaultSiblings) {
      const newBranch = this._generateFreeBranchName(
        sib.ply,
        parentPath,
        sib.newIndex,
        taken
      );
      if (newBranch === sib.oldBranch) continue;

      const tempBranch = `__temp_sib_${sib.oldIndex}__`;
      tempRenames.push({
        oldBranch: sib.oldBranch,
        tempBranch,
        newBranch,
      });
    }

    // First pass: rename intermediate siblings to temp names
    for (const rename of tempRenames) {
      this.plies.forEach((p) => {
        if (p.branch === rename.oldBranch) {
          p.branch = rename.tempBranch;
          p.linenum.branch = rename.tempBranch;
        } else if (p.branch.startsWith(rename.oldBranch + "/")) {
          p.branch =
            rename.tempBranch + p.branch.substring(rename.oldBranch.length);
          p.linenum.branch = p.branch;
        }
      });
    }

    // Rename old main branches
    const newBranchRegExp = new RegExp(
      "^" + (branch ? escapeRegExp(mainBranch) + "(\\/|$)" : "")
    );
    const oldBranchFull =
      branch && mainBranch ? oldMainNewBranch + "$1" : oldMainNewBranch;
    oldMain.forEach((ply) => {
      if (branch && mainBranch) {
        ply.branch = ply.branch.replace(newBranchRegExp, oldBranchFull);
      } else {
        ply.branch =
          ply.branch === mainBranch
            ? oldMainNewBranch
            : oldMainNewBranch + "/" + ply.branch;
      }
      ply.linenum.branch = ply.branch;
      if (this.board.plyID === ply.id) {
        this.board.targetBranch = ply.branch;
      }
    });

    // Second pass: rename intermediate siblings from temp to final names
    for (const rename of tempRenames) {
      this.plies.forEach((p) => {
        if (p.branch === rename.tempBranch) {
          p.branch = rename.newBranch;
          p.linenum.branch = rename.newBranch;
        } else if (p.branch.startsWith(rename.tempBranch + "/")) {
          p.branch =
            rename.newBranch + p.branch.substring(rename.tempBranch.length);
          p.linenum.branch = p.branch;
        }
      });
    }
    // Update targetBranch if affected by intermediate sibling renames
    if (tempRenames.length) {
      for (const rename of tempRenames) {
        if (currentTargetBranch === rename.oldBranch) {
          this.board.targetBranch = rename.newBranch;
          break;
        } else if (currentTargetBranch.startsWith(rename.oldBranch + "/")) {
          this.board.targetBranch =
            rename.newBranch +
            currentTargetBranch.substring(rename.oldBranch.length);
          break;
        }
      }
    }

    // Move new main plies into position
    let plies = [...this.plies];

    // Swap moves' first plies if necessary
    if (newMain[0].move.ply1.isNop) {
      const nop = newMain[0].move.ply1;
      newMain[0].move.plies[0] = oldMain[0].move.ply1;
      oldMain[0].move.plies[0] = nop;
    }

    // Get only the plies directly in the branch being promoted (not child branches)
    // These are the plies that need to be moved to the main position
    // After renaming, plies that were in `branch` are now in `mainBranch`
    const branchPlies = newMain.filter((p) => p.branch === mainBranch);

    // Remove branch plies from their current positions (they may not be contiguous)
    const branchPlyIds = new Set(branchPlies.map((p) => p.id));
    plies = plies.filter((p) => !branchPlyIds.has(p.id));
    // Find the new insertion point - it's where the main branch ply now is
    // (its index shifted if we removed plies before it)
    const mainBranchPly = ply.branches[0];
    const insertIndex = plies.indexOf(mainBranchPly);
    // Insert them at the new position (sorted by their original index to maintain order)
    branchPlies.sort((a, b) => a.index - b.index);
    plies.splice(insertIndex, 0, ...branchPlies);
    this._renumberPlies(plies);

    // Mark old main as new branch
    oldMain[0].linenum.isRoot = true;

    // Sort ALL siblings arrays after ID changes
    plies.forEach((ply) => {
      if (ply.branches.length) {
        ply.branches.sort((a, b) => a.id - b.id);
      }
    });

    // Rebuild branches object and branches.parent references
    let branches = {};
    plies.forEach((ply) => {
      if (!(ply.branch in branches)) {
        branches[ply.branch] = ply;
      }
      if (ply.branches.length) {
        ply.branches.parent = branches[ply.branch];
      }
    });

    this.branches = branches;
    this.plies = plies;

    if (recursively && mainBranch) {
      this._updatePTN();
      this.init({ ...this.params, ptn: this.ptn });
      this._makeBranchMain(mainBranch, true);
    }

    return true;
  }

  makeBranchMain(branch, recursively = false) {
    if (!branch || !(branch in this.branches)) {
      // The main line or an unknown branch: nothing to promote
      return;
    }
    this.recordChange(() => {
      // Save position using serializable path (survives init)
      const currentPly = this.board.ply;
      const plyIsDone = this.board.plyIsDone;
      const path = currentPly ? currentPly.getSerializablePath() : null;

      if (this._makeBranchMain(branch, recursively)) {
        this._updatePTN();
      }

      this.init({ ...this.params, ptn: this.ptn });

      // Restore position using the path
      if (path) {
        const targetPly = this.findPlyFromPath(path);
        if (targetPly) {
          this.board.goToPly(targetPly.id, plyIsDone);
        }
      }
    });
  }

  _renameBranch(oldBranch, newBranch, force = false) {
    if (oldBranch === newBranch) {
      return false;
    }

    const oldBranchRegExp = new RegExp(
      "^" + (oldBranch ? escapeRegExp(oldBranch) + "(\\/|$)" : "")
    );
    const newBranchFull = newBranch ? newBranch + "$1" : "";

    if (!force) {
      if (!Linenum.validateBranch(newBranch, true)) {
        throw new Error("Invalid branch name");
      }
      if (!(oldBranch in this.branches)) {
        throw new Error("Invalid branch");
      }
      if (newBranch in this.branches) {
        throw new Error("Branch already exists");
      }
    }

    // Update moves/linenums
    this.moves.forEach((move) => {
      move.branch = move.branch.replace(oldBranchRegExp, newBranchFull);
      this.board.dirtyMove(move.id);
      move.plies.forEach((ply) => {
        if (ply) {
          this.board.dirtyPly(ply.id);
        }
      });
    });

    // Update branches
    let branches = {};
    Object.values(this.branches).forEach((ply) => {
      if (ply) {
        if (
          !(ply.branch in branches) ||
          ply.index < branches[ply.branch].index
        ) {
          branches[ply.branch] = ply;
        }
      }
    });
    this.branches = branches;

    // Update targetBranch
    this.board.targetBranch = this.board.targetBranch.replace(
      oldBranchRegExp,
      newBranchFull
    );

    return true;
  }

  renameBranch(oldBranch, newBranch) {
    this.recordChange(() => {
      if (this._renameBranch(oldBranch, newBranch)) {
        this._updatePTN();
        this.board.updatePTNOutput();
        this.board.updatePositionOutput();
      }
    });
  }

  _trimToPly() {
    if (this.board.plyIsDone && !this.board.nextPly) {
      this._trimToBoard();
      return true;
    }

    // The trimmed game starts from the current position with the next ply
    let newPly = this.board.plyIsDone ? this.board.nextPly : this.board.ply;
    if (!newPly) {
      return false;
    }
    const tps = this.board.tps;

    // Make the new first ply's line the main line, keeping its siblings
    if (newPly.branch) {
      const path = newPly.getSerializablePath();
      this._makeBranchMain(newPly.branch, true);
      this._updatePTN();
      this.init({ ...this.params, ptn: this.ptn });
      newPly = this.findPlyFromPath(path);
      if (!newPly || newPly.branch) {
        throw new Error("Failed to promote branch");
      }
    }

    // Keep the new first ply, its siblings, and everything after them
    const roots = newPly.branches.length ? newPly.branches : [newPly];
    const isKept = (ply) => {
      for (; ply; ply = ply.parent) {
        if (roots.includes(ply)) {
          return true;
        }
      }
      return false;
    };
    const removed = this.plies.filter((ply) => ply && !isKept(ply));

    // Park the board on a ply that stays, so removing the others never
    // navigates through them
    this.board._setPly(newPly.id, false);
    this.board.targetBranch = "";

    // Remove branches that split off before the new first ply, then the
    // plies leading up to it. Plies already removed with their branch are
    // skipped.
    removed
      .filter((ply) => ply.branch)
      .forEach((ply) => this._deletePly(ply.id, true, true));
    removed
      .filter((ply) => !ply.branch)
      .forEach((ply) => this._deletePly(ply.id, false, true));

    this.tags.tps = new Tag(false, "tps", tps);
    this._updatePTN();
    this.init({ ...this.params, ptn: this.ptn, state: { plyIndex: 0 } });
    return true;
  }

  trimToPly() {
    if (!this.board.ply || (!this.board.plyID && !this.board.plyIsDone)) {
      return;
    }
    this.recordChange(this._trimToPly);
  }

  _trimToBoard() {
    this.init({
      ...this.params,
      ptn: this.headerText(),
      state: null,
      tags: {
        ...this.tags,
        tps: new Tag(false, "tps", this.board.tps),
      },
    });
  }

  trimToBoard() {
    if (!this.board.ply) {
      return;
    }
    this.recordChange(this._trimToBoard);
  }

  trimBranches() {
    // In a live or online game the main line mirrors the server, so trim to what
    // the server has of it rather than to whichever branch is being viewed. An
    // online game's is the server's even before it has any moves
    const protectedCount = this.getProtectedMainlinePlies().length;
    if (this.config.isOnline || protectedCount) {
      this.trimToMainline(protectedCount);
      return;
    }
    if (Object.keys(this.branches).length === 1) {
      return;
    }
    this.recordChange(() => {
      this.init({
        ...this.params,
        ptn: this.toString({ showAllBranches: false }),
        state: { ...this.minState, targetBranch: "" },
      });
    });
  }

  // Keep only the first `count` main-line plies: no branches, and nothing
  // after them. With 0, no moves are left at all.
  trimToMainline(count) {
    const mainline = this.plies.filter((ply) => ply && !ply.branch);
    const kept = mainline.slice(0, count);
    if (
      kept.length === mainline.length &&
      Object.keys(this.branches).length <= 1
    ) {
      return;
    }

    const last = kept[kept.length - 1];
    const lastState = {
      targetBranch: "",
      plyIndex: last ? last.index : 0,
      plyIsDone: Boolean(last),
      ply: last ? last.toString() : "",
    };
    const state = kept.includes(this.board.ply)
      ? { ...this.minState, targetBranch: "" }
      : lastState;

    this.recordChange(() => {
      const copy = (ptn) =>
        new this.constructor({ ptn, state: lastState, config: this.config });

      // Drop the branches, then the rest of the main line
      const trimmed = copy(copy(this.ptn).toString({ showAllBranches: false }));
      const removed = trimmed.plies.slice(kept.length);
      if (removed.length) {
        // A result that the removed plies reached isn't the game's, unless it's
        // an online game that has ended, whose result is the server's
        const { result } = removed[removed.length - 1];
        const isFinal = this.config.isOnline && this.config.hasEnded;
        if (!isFinal && result && result.text === trimmed.tag("result")) {
          delete trimmed.tags.result;
        }
        trimmed._deletePly(removed[0].id, true);
        trimmed._updatePTN();
      }
      this.init({ ...this.params, ptn: trimmed.ptn, state });
    });
  }

  _deletePly(plyID, removeDescendents = false, removeOrphans = false) {
    const ply = this.plies[plyID];
    if (!ply) {
      return false;
    }
    const move = ply.move;

    // Navigate the board away from this ply if it's the current position.
    // Called both before and after descendant removal, because recursive
    // descendant deletion can walk the board back here via prevPly.
    const navigateAway = () => {
      if (this.board.plyID !== plyID) return;
      const isDone = this.board.plyIsDone;
      // Undo current ply
      if (isDone) {
        this.board._undoPly();
      }
      // If deleting a ply with branches/siblings...
      if (ply.branches && ply.branches.length > 1) {
        let index = ply.branches.findIndex((p) => ply.id === p.id);
        let targetPly = null;
        if (index < ply.branches.length - 1) {
          // Go to the first ply of the next sibling branch
          targetPly = ply.branches[index + 1];
        } else if (index > 0) {
          // Last sibling; go to the previous sibling branch
          targetPly = ply.branches[index - 1];
        }
        if (targetPly) {
          if (ply.branch !== targetPly.branch) {
            this.board.targetBranch = targetPly.branch;
          }
          this.board._setPly(targetPly.id, isDone);
        } else if (ply.parent) {
          // No siblings remain; go to parent ply
          const parentPly = ply.parent;
          if (ply.branch !== parentPly.branch) {
            this.board.targetBranch = parentPly.branch;
          }
          this.board._setPly(parentPly.id, true);
        }
      } else {
        // No sibling branches; go to the previous ply if there is one
        const prevPly = this.board.prevPly;
        if (prevPly) {
          if (ply.branch !== prevPly.branch) {
            this.board.targetBranch = prevPly.branch;
          }
          this.board._setPly(prevPly.id, true);
        }
      }
    };

    navigateAway();

    // Remove descendents
    if (removeDescendents) {
      // children[0] is the main continuation in the same branch
      // (branch alternatives are children of the parent, not of this ply)
      const nextPly = ply.children[0] || null;
      if (nextPly) {
        this._deletePly(nextPly.id, true, true);
      }
    }

    navigateAway();

    // Remove branch(es)
    if (ply.branches && ply.branches.length > 1) {
      if (ply.branches[0] === ply) {
        if (removeOrphans) {
          // Remove all sibling branches (orphans from ancestor cleanup)
          ply.branches
            .slice(1)
            .forEach((sibling) =>
              this._deletePly(sibling.id, true, removeOrphans)
            );
        } else {
          // Replace with next branch
          const nextBranchPly = ply.branches[1];
          const nextBranch = nextBranchPly.branch;

          // Remove ply
          this.plies[ply.id] = null;

          // Replace or merge with next branch
          this.moves.splice(this.moves.indexOf(nextBranchPly.move), 1);
          if (ply.player === 1) {
            move.ply2 = nextBranchPly.move.ply2;
            move.ply1 = nextBranchPly;
          } else {
            move.ply2 = nextBranchPly;
          }

          // Make next branch primary
          this._renameBranch(nextBranch, ply.branch, true);
        }
      } else {
        ply.branches[0].removeBranch(ply);
      }
    }

    // Remove ply
    this.removePlyComments(ply.id);
    if (move.plies[ply.player - 1] === ply) {
      // Remove from move if not replaced
      move.setPly(null, ply.player - 1);
    }
    this.plies[ply.id] = null;

    // Remove move if necessary
    if (move.plies.length === 0 && this.moves.length > 1) {
      this.moves.splice(this.moves.indexOf(move), 1);
    }

    // Make sure target branch exists
    if (!(this.board.targetBranch in this.branches)) {
      this.board.targetBranch = this.board.ply ? this.board.ply.branch : "";
    }

    return true;
  }

  deletePly() {
    this.deletePlies.apply(this, arguments);
  }

  _deletePlies(plyIDs, removeDescendents = false, removeOrphans = false) {
    let success = false;
    let i = 0;
    while (
      i < plyIDs.length &&
      (success = this._deletePly(plyIDs[i++], removeDescendents, removeOrphans))
    ) {
      // Delete plies unless there's a problem
    }
    return success;
  }

  deletePlies(
    plyIDs,
    recordChange = true,
    removeDescendents = false,
    removeOrphans = false
  ) {
    let success = false;

    const mutate = () => {
      if (isArray(plyIDs)) {
        success = this._deletePlies(plyIDs, removeDescendents, removeOrphans);
      } else {
        success = this._deletePly(plyIDs, removeDescendents, removeOrphans);
      }
      if (success) {
        this._updatePTN();
      }
    };

    if (recordChange) {
      this.recordChange(mutate);
    } else {
      mutate();
    }

    this.init(this.params);
    return success;
  }

  deleteBranch(branch, recordChange = true) {
    if (!(branch in this.branches)) {
      throw new Error("Invalid branch");
    }
    this.deletePly(this.branches[branch].id, recordChange, true);
  }

  _insertPly(
    ply,
    isAlreadyDone = false,
    replaceCurrent = false,
    skipOutput = false
  ) {
    let boardPly = this.board.ply;
    const tps = this.board.tps;

    // Changing the stone just placed rewrites that ply, unless it is one a
    // live game has played: then the change is a branch of the viewer's own
    const keepCurrent = Boolean(
      replaceCurrent && boardPly && this.isProtectedMainlinePly(boardPly.id)
    );

    if (ply.constructor !== Ply) {
      if (Linenum.test(ply) || Result.test(ply)) {
        // Silently ignore line numbers and results
        return;
      }

      // The marks written after a move (a1?, c3!) are its evaluation
      const marks = String(ply).match(/[?!'"]+$/);
      ply = Ply.parse(ply, {
        evaluation: marks ? Evaluation.parse(marks[0]) : null,
        id:
          replaceCurrent && boardPly && !this.board.nextPly && !keepCurrent
            ? boardPly.id
            : this.plies.length,
        color: replaceCurrent && boardPly ? boardPly.color : this.board.color,
        player: replaceCurrent && boardPly ? boardPly.player : this.board.turn,
        beforeTPS: tps,
      });
    } else {
      ply.beforeTPS = tps;
    }
    // Replacing the current ply (placement cycling) starts from the position
    // before it, not the one it left on the board
    ply.tpsBefore =
      replaceCurrent && this.board.plyIsDone && boardPly && boardPly.tpsBefore
        ? boardPly.tpsBefore
        : this.board.tps;

    // Validate
    if (
      this.board.isGameEnd &&
      !this.board.isGameEndDefault &&
      !isAlreadyDone
    ) {
      throw new Error("The game has ended");
    }
    if (ply.pieceCount > this.size) {
      throw new Error("Ply violates carry limit");
    }
    if (!ply.isValid()) {
      throw new Error("Invalid ply");
    }
    if (
      this.board.isFirstMove &&
      this.openingSwap &&
      (ply.specialPiece || ply.movement)
    ) {
      throw new Error("Invalid first move");
    }
    // No-edge swap: player 1's first placement keeps off the edges
    if (
      !isAlreadyDone &&
      this.board.isNoEdgePlacement &&
      (ply.x === 0 ||
        ply.y === 0 ||
        ply.x === this.size - 1 ||
        ply.y === this.size - 1)
    ) {
      throw new Error("Invalid first move");
    }
    if (!isAlreadyDone) {
      if (replaceCurrent && this.board.plyIsDone) {
        this.board._undoMoveset(boardPly.toMoveset(), boardPly.color, boardPly);
      }
      this.board._doMoveset(ply.toMoveset(), ply.color, ply);
      this.board._undoMoveset(ply.toMoveset(), ply.color, ply);
      if (replaceCurrent && this.board.plyIsDone) {
        this.board._doMoveset(boardPly.toMoveset(), boardPly.color, boardPly);
      }
    }

    this.board.dirtyPly(ply.id);
    if (replaceCurrent && !this.board.plyIsDone && this.board.prevPly) {
      this.board._setPly(this.board.prevPly.id, true);
    } else if (!replaceCurrent && this.board.plyIsDone && this.board.nextPly) {
      this.board._setPly(this.board.nextPly.id, false);
    }

    boardPly = this.board.ply;
    let move = this.board.move;

    const replaceInPlace =
      replaceCurrent && !this.board.nextPly && !keepCurrent;

    if (!move.plies[ply.player - 1]) {
      // Next ply in the move
      move.setPly(ply, ply.player - 1);
      if (ply.id === 0) {
        this.branches[ply.branch] = ply;
      }
    } else if (
      !move ||
      (!replaceCurrent &&
        ply.player === 1 &&
        !this.board.nextPly &&
        this.board.plyIsDone)
    ) {
      // Next move in the branch
      const number = this.board.number + 1;
      move = this.moves.find(
        ({ linenum }) =>
          linenum.branch === this.board.branch && linenum.number === number
      );
      if (move) {
        move.ply1 = ply;
      } else {
        // New move
        move = new Move({
          game: this,
          id: this.moves.length,
          linenum: new Linenum(number + ". ", this, this.board.branch),
          ply1: ply,
        });
        this.moves.push(move);
        this.board.dirtyMove(move.id);
      }
    } else {
      // Check to see if ply already exists
      let equalPly = null;
      if (this.board.plyIsDone && !replaceCurrent) {
        if (this.board.nextPly && this.board.nextPly.isEqual(ply)) {
          equalPly = this.board.nextPly;
        }
      } else if (boardPly) {
        if (boardPly.isEqual(ply)) {
          equalPly = boardPly;
        } else if (boardPly.branches.length) {
          equalPly = boardPly.branches.find((branch) => branch.isEqual(ply));
        }
      }
      if (equalPly) {
        if (isAlreadyDone) {
          if (!this.board.targetBranch.startsWith(equalPly.branch + "/")) {
            this.board.targetBranch = equalPly.branch;
          }
          this.board._setPly(equalPly.id, true);
          this.board._afterPly(equalPly, true);
          this.board.setRoads(equalPly.result ? equalPly.result.roads : null);
          this.board.updatePTNBranchOutput();
        } else {
          if (replaceInPlace) {
            // Delete newly formed branch
            this.recordChange(() => {
              if (this.board.plyIsDone) {
                this.board._undoPly();
              }
              let plyID = this.board.plyID;
              this.board.goToPly(equalPly.id, true);
              this.deletePly(plyID, false);
            });
          } else {
            this.board.goToPly(equalPly.id, true);
          }
        }
        return this.board.updatePositionOutput();
      }

      if (replaceInPlace) {
        // Replace ply
        move.setPly(ply, ply.player - 1);
      } else {
        // New branch
        if (
          (replaceCurrent || !this.board.plyIsDone) &&
          boardPly &&
          boardPly.branches.length
        ) {
          ply.branch = this.newBranchID(
            boardPly ? boardPly.branches[0].branch : "",
            this.board.number,
            ply.player
          );
        } else {
          ply.branch = this.newBranchID(
            this.board.branch,
            this.board.number,
            ply.player
          );
        }

        move = new Move({
          game: this,
          id: this.moves.length,
          linenum: new Linenum(this.board.number + ". ", this, ply.branch),
        });

        if (ply.player === 2) {
          move.ply1 = Nop.parse("--");
        }
        move.setPly(ply, ply.player - 1);
        this.moves.push(move);
        this.branches[ply.branch] = ply;
        ply.branches.forEach((ply) => {
          this.board.dirtyPly(ply.id);
        });
      }
    }

    if (
      move.number === this.firstMoveNumber &&
      this.firstPlayer === 2 &&
      !move.ply1
    ) {
      move.ply1 = Nop.parse("--");
    }

    if (ply.id === this.board.plyID) {
      this.plies.splice(ply.id, 1, ply);
      this.board.plies.splice(ply.index, 1, ply);
    } else {
      this.plies.push(ply);
    }

    // Mutate

    this.board.targetBranch = ply.branch;

    if (!isAlreadyDone) {
      // do ply;
      if (!boardPly && ply.id === 0) {
        this.board._setPly(ply.id, false);
        this.board._doPly();
      } else if (replaceCurrent && ply.id === this.board.plyID) {
        this.board._undoPly();
        this.board._doPly();
      } else {
        this.board.goToPly(ply.id, true, skipOutput);
      }
    } else {
      this.board._setPly(ply.id, true);
    }

    if (ply.id === 0 && !this.tag("date")) {
      // Record date and time
      this.setTags(Tag.now(), false, false);
    }

    this.board.updateSquareConnections();
    if (this.board.checkGameEnd(false)) {
      if (ply.branch === "" && !this.tag("result")) {
        // Record result
        this.setTags({ result: ply.result.text }, false, false);
      }
      this.board.dirtyPly(ply.id);
      this.board.setRoads(ply.result.roads || null);
    }
    ply.tpsAfter = this.board.tps;

    return ply;
  }

  // Add the mark the auto-annotator found for a new ply: "tinue" gives it
  // the tinue mark, which subsumes tak, and any other truthy value the tak
  // mark. A ply that is already marked tinue is left alone.
  _applyAutoMark(ply, mark) {
    if (!mark || !(ply instanceof Ply)) return;
    if (ply.evaluation && ply.evaluation.tinue) return;
    const existing = ply.evaluation ? ply.evaluation.text : "";
    if (mark === "tinue") {
      ply.evaluation = Evaluation.parse(existing.replace(/'/g, "") + '"');
    } else if (!existing.includes("'")) {
      ply.evaluation = Evaluation.parse(existing + "'");
    } else {
      return;
    }
    this.board.dirtyPly(ply.id);
  }

  insertPly(
    ply,
    isAlreadyDone = false,
    replaceCurrent = false,
    takMark = false
  ) {
    return this.recordChange(() => {
      const inserted = this._insertPly(ply, isAlreadyDone, replaceCurrent);
      if (inserted) {
        this._applyAutoMark(inserted, takMark);
        this._updatePTN();
        this.board.updatePTNOutput();
        this.board.updatePositionOutput();
        this.board.updateBoardOutput();
        if (isFunction(this.onInsertPly)) {
          if (ply.constructor === Ply) {
            ply = ply.text;
          } else {
            ply = new Ply(ply, {}).text;
          }
          this.onInsertPly(this, ply);
        }
        return true;
      }
    });
  }

  // Insert a ply originating from an interactive board action. When the
  // Vuex-layer hook `onInsertPlyInteractive` is installed, delegates the
  // whole operation to it so any pre-check + commit runs inside a mutation
  // handler. Otherwise falls back to a direct (synchronous) insert.
  insertPlyInteractive(ply, isAlreadyDone = false, replaceCurrent = false) {
    if (isFunction(this.onInsertPlyInteractive)) {
      return this.onInsertPlyInteractive(ply, isAlreadyDone, replaceCurrent);
    }
    return this.insertPly(ply, isAlreadyDone, replaceCurrent);
  }

  appendPly(ply, takMark = false) {
    const wasAtEnd = this.board.ply
      ? !this.board.ply.branch && !this.board.nextPly && this.board.plyIsDone
      : this.plies.length === 0;
    const restorePlyID = this.board.plyID;
    const restorePlyIsDone = this.board.plyIsDone;

    const restoreBoardPosition = () => {
      if (restorePlyID >= 0) {
        this.board.goToPly(restorePlyID, restorePlyIsDone);
      } else if (this.plies.length) {
        this.board.goToPly(this.plies[0].id, false);
      }
    };

    return this.recordChange(() => {
      if (!wasAtEnd) {
        this.board.goToEndOfMainBranch();
      }
      try {
        const inserted = this._insertPly(ply);
        if (inserted) {
          this._applyAutoMark(inserted, takMark);
          this._updatePTN();
          this.board.updatePTNOutput();
          this.board.updatePositionOutput();
          this.board.updateBoardOutput();
          if (isFunction(this.onAppendPly)) {
            if (ply.constructor === Ply) {
              ply = ply.text;
            } else {
              ply = new Ply(ply, {}).text;
            }
            this.onAppendPly(this, ply);
          }
          if (!wasAtEnd) {
            restoreBoardPosition();
          }
          return true;
        } else if (!wasAtEnd) {
          restoreBoardPosition();
        }
      } catch (error) {
        console.error(error);
        if (!wasAtEnd) {
          restoreBoardPosition();
        }
      }
    });
  }

  insertPlies(plies, prev = 0, takMarks = null) {
    const returnedPlies = [];
    return this.recordChange(() => {
      for (let i = 0; i < plies.length; i++) {
        try {
          const ply = this._insertPly(plies[i], false, false, true);
          if (ply) {
            this._applyAutoMark(ply, takMarks && takMarks[i]);
            returnedPlies.push(ply);
          }
        } catch (error) {
          console.error(error);
          break;
        }
      }
      if (prev) {
        const destination = this.board.getPrevPly(prev);
        if (destination) {
          this.board.goToPly(destination.id, true, true);
        }
      }
      this._updatePTN();
      this.board.updatePTNOutput();
      this.board.updatePositionOutput();
      this.board.updateBoardOutput();
      this.board.updatePTNBranchOutput();
      return returnedPlies;
    });
  }

  newBranchID(branch, number, player) {
    const prefix = branch ? branch + "/" : "";
    player = player ? (player === 2 ? "b" : "w") : "";
    let i = 1;
    do {
      branch = prefix + number + player + i++;
    } while (branch in this.branches);
    return branch;
  }
}
